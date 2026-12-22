-- 第四輪交叉審查後的補強：
-- 1. 觸發完成時確認這次排的訊息全部放行成功；有任何一則已經不在（例如處理太久被清掉），整筆不算完成，交給重試重新處理。
-- 2. 認領下一則訊息時，用（建立時間, id）比較先後，建立時間相同也不會插隊。
-- 3. 退回用量和佔用用量用同一把鎖，接手處理與舊處理的還原不會互相踩到。
-- 4. 刪除顧客時，這位顧客還有事件正在處理就先不刪（回 busy），避免處理完又把顧客建回來。
-- 註：下面的「5 分鐘」和 src/lib/engine/deliver.ts 的 STUCK_MS、claim_webhook_event 的重新領取時間一致，要改請一起改。

create or replace function public.finish_campaign_hit(p_hit uuid, p_messages uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_released int;
begin
  update public.messages m set status = 'queued' where m.id = any (p_messages) and m.status = 'held';
  get diagnostics v_released = row_count;
  if v_released <> coalesce(cardinality(p_messages), 0) then
    raise exception 'held messages missing: expected %, released %', coalesce(cardinality(p_messages), 0), v_released;
  end if;
  update public.campaign_hits h set completed_at = now() where h.id = p_hit and h.completed_at is null;
  if not found then
    raise exception 'campaign hit not found or already completed';
  end if;
end;
$$;

revoke execute on function public.finish_campaign_hit(uuid, uuid[]) from public, anonymous, authenticated;
grant execute on function public.finish_campaign_hit(uuid, uuid[]) to service_role;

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
  -- 那個事件若失敗而撤回保留訊息，這則要等下一次補送（排程每分鐘一次）才會送出。
  if exists (
    select 1 from public.messages m
    where m.contact_id = p_contact and m.status = 'held'
      and (m.created_at, m.id) < (v_created, v_id)
      and m.created_at > now() - interval '5 minutes'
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
    -- 和 consume_usage 同一把鎖。
    perform pg_advisory_xact_lock(hashtextextended('usage:' || p_workspace::text || ':' || p_key, 0));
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

-- 回傳 'deleted'、'not_found' 或 'busy'（有訊息正在送出或事件正在處理，稍後再試）。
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
  -- 鎖住這位顧客的事件，事件不會在檢查之後才被領取。
  perform 1 from public.webhook_events e
  where e.platform = v_platform and e.channel_external_id = v_channel_external and e.from_id = v_external
  for update;
  if exists (
    select 1 from public.webhook_events e
    where e.platform = v_platform and e.channel_external_id = v_channel_external and e.from_id = v_external
      and e.status = 'processing' and coalesce(e.claimed_at, e.created_at) > now() - interval '5 minutes'
  ) then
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
