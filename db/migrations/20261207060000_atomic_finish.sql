-- 第五輪交叉審查後的補強：
-- 1. 留言觸發「標記完成」與「放行訊息」在同一個交易裡完成，中間不會因為中斷而漏回覆。
-- 2. 認領下一則訊息時，同一位顧客有更早建立、還在保留中的訊息就先等它，不讓較新的訊息插隊。
-- 3. 退回用量時，依當初扣的月份與種類退回（跨月重試不會退錯月份）。
-- 4. 刪除顧客改由資料庫一次完成：鎖住顧客，有訊息正在送出時先不刪；同時刪掉這位顧客的原始事件。

-- ───────────────────────── 1. 觸發完成 ─────────────────────────

create or replace function public.finish_campaign_hit(p_hit uuid, p_messages uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.messages m set status = 'queued' where m.id = any (p_messages) and m.status = 'held';
  update public.campaign_hits h set completed_at = now() where h.id = p_hit;
  if not found then
    raise exception 'campaign hit not found';
  end if;
end;
$$;

revoke execute on function public.finish_campaign_hit(uuid, uuid[]) from public, anonymous, authenticated;
grant execute on function public.finish_campaign_hit(uuid, uuid[]) to service_role;

-- ───────────────────────── 2. 認領下一則訊息 ─────────────────────────

create or replace function public.claim_next_message(p_contact uuid)
returns setof public.messages
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_created timestamptz;
begin
  -- 同一位顧客的認領排隊進行，「檢查有沒有送出中」與「認領」之間不會被插隊。
  perform 1 from public.contacts c where c.id = p_contact for update;
  if not found then
    return;
  end if;
  if exists (select 1 from public.messages m where m.contact_id = p_contact and m.status = 'sending') then
    return;
  end if;
  select m.id, m.created_at into v_id, v_created
  from public.messages m
  where m.contact_id = p_contact and m.status = 'queued'
  order by m.created_at, m.id
  limit 1;
  if v_id is null then
    return;
  end if;
  -- 更早的訊息還在保留中（那個事件還在處理）：先等它放行，不讓這則插隊。
  -- 保留超過 5 分鐘的是中斷留下的，不用等（排程會清掉）。
  if exists (
    select 1 from public.messages m
    where m.contact_id = p_contact and m.status = 'held'
      and m.created_at < v_created and m.created_at > now() - interval '5 minutes'
  ) then
    return;
  end if;
  return query
    update public.messages m
    set status = 'sending', attempts = m.attempts + 1, sending_at = now()
    where m.id = v_id
    returning m.*;
end;
$$;

revoke execute on function public.claim_next_message(uuid) from public, anonymous, authenticated;
grant execute on function public.claim_next_message(uuid) to service_role;

-- ───────────────────────── 3. 退回用量 ─────────────────────────

create or replace function public.release_usage(p_workspace uuid, p_month date, p_kind text, p_key text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_month date := p_month;
  v_kind text := p_kind;
begin
  if p_key is not null then
    -- 依當初扣的月份與種類退回。
    delete from public.usage_events e
    where e.workspace_id = p_workspace and e.key = p_key
    returning e.month, e.kind into v_month, v_kind;
    if not found then
      return;
    end if;
  end if;
  update public.usage_counters u
  set count = u.count - 1
  where u.workspace_id = p_workspace and u.month = v_month and u.kind = v_kind and u.count > 0;
end;
$$;

revoke execute on function public.release_usage(uuid, date, text, text) from public, anonymous, authenticated;
grant execute on function public.release_usage(uuid, date, text, text) to service_role;

-- ───────────────────────── 4. 刪除顧客 ─────────────────────────

-- 回傳 'deleted'、'not_found' 或 'busy'（有訊息正在送出，稍後再試）。
create or replace function public.delete_contact(p_workspace uuid, p_contact uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_external text;
  v_platform text;
  v_channel_external text;
begin
  -- 和認領訊息用同一把鎖：鎖住之後，不會有新的訊息開始送給這位顧客。
  select c.external_user_id, ch.platform, ch.external_id
  into v_external, v_platform, v_channel_external
  from public.contacts c
  join public.channels ch on ch.id = c.channel_id
  where c.id = p_contact and c.workspace_id = p_workspace
  for update of c;
  if not found then
    return 'not_found';
  end if;
  if exists (select 1 from public.messages m where m.contact_id = p_contact and m.status = 'sending') then
    return 'busy';
  end if;
  -- 這位顧客的原始事件通知（內含留言與私訊全文）一起刪除，也避免還沒處理的事件把顧客建回來。
  delete from public.webhook_events e
  where e.platform = v_platform and e.channel_external_id = v_channel_external and e.from_id = v_external;
  delete from public.contacts c where c.id = p_contact;
  return 'deleted';
end;
$$;

revoke execute on function public.delete_contact(uuid, uuid) from public, anonymous, authenticated;
grant execute on function public.delete_contact(uuid, uuid) to service_role;
