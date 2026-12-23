-- 通知審查後的修正：
--   1. 認領改成 5 分鐘的租約：送到一半中斷，之後會再送。沒送成功隔 2 分鐘再試，不會一直卡著別家。
--   2. 等待中的人改說要找真人時，馬上再通知一次。
--
-- 回滾：drop function public.finish_waiting_notices(uuid[], timestamptz, boolean), public.mark_waiting(uuid, text, timestamptz, int);
--   alter table public.contacts drop column waiting_retry_at; 再重新執行 20261231000000_ai_drafts.sql 裡的 mark_waiting 與 claim_waiting_notices。

-- 在這個時間之前先不要通知：別的程序正在送，或剛剛沒送成功
alter table public.contacts add column waiting_retry_at timestamptz;

drop function public.mark_waiting(uuid, text, timestamptz);
create function public.mark_waiting(p_contact uuid, p_reason text, p_at timestamptz, p_hold_seconds int default 0)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.contacts c
  set waiting_since = coalesce(c.waiting_since, p_at),
      waiting_reason = case when c.waiting_reason = 'human' or (c.waiting_reason = 'draft' and p_reason = 'message') then c.waiting_reason else p_reason end,
      waiting_notified_at = case when renew.yes then null else c.waiting_notified_at end,
      waiting_retry_at = case when renew.yes then now() + make_interval(secs => p_hold_seconds) else c.waiting_retry_at end
  from (
    select x.waiting_since is null or x.waiting_notified_at < now() - interval '30 minutes'
      or (p_reason = 'human' and x.waiting_reason is distinct from 'human') as yes
    from public.contacts x where x.id = p_contact for update
  ) renew
  where c.id = p_contact;
$$;

create or replace function public.claim_waiting_notices()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workspace uuid;
  v_fans jsonb;
  v_lease timestamptz := now() + interval '5 minutes';
begin
  select c.workspace_id into v_workspace
  from public.contacts c join public.channels ch on ch.id = c.channel_id
  where c.waiting_since is not null and c.waiting_notified_at is null and coalesce(c.waiting_retry_at <= now(), true) and ch.mode = 'live'
  order by c.waiting_since limit 1;
  if v_workspace is null then
    return null;
  end if;
  with due as (
    select c.id, ch.name as channel
    from public.contacts c join public.channels ch on ch.id = c.channel_id
    where c.workspace_id = v_workspace and c.waiting_since is not null and c.waiting_notified_at is null
      and coalesce(c.waiting_retry_at <= now(), true) and ch.mode = 'live'
    order by c.waiting_since limit 3
    for update of c skip locked
  ), claimed as (
    update public.contacts c set waiting_retry_at = v_lease from due where c.id = due.id
    returning c.id, coalesce(nullif(c.display_name, ''), nullif(c.username, '')) as name, due.channel, c.waiting_reason, c.waiting_since
  )
  select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'channel', f.channel, 'reason', f.waiting_reason) order by f.waiting_since) into v_fans from claimed f;
  if v_fans is null then
    return null;
  end if;
  return jsonb_build_object(
    'workspace', v_workspace,
    'lease', v_lease,
    'fans', v_fans,
    'devices', coalesce((
      select jsonb_agg(jsonb_build_object('id', d.id, 'endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth))
      from (
        select d.* from public.push_devices d
        join public.workspace_members m on m.user_id = d.user_id
        join accounts.sessions s on s.token_hash = d.session_hash
        where m.workspace_id = v_workspace and s.expires_at > now()
        order by d.created_at desc limit 5
      ) d
    ), '[]'),
    'owners', coalesce((select jsonb_agg(e) from public.workspace_owner_emails(v_workspace) e), '[]')
  );
end;
$$;

-- 回報這一批送出的結果。送的時候情況變了（改說找真人、已經處理完）租約就對不上，不會蓋掉新的狀態。
create function public.finish_waiting_notices(p_contacts uuid[], p_lease timestamptz, p_sent boolean)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.contacts c
  -- 等超過一小時還送不出去就不再試，收件匣裡看得到
  set waiting_notified_at = case when p_sent or c.waiting_since < now() - interval '1 hour' then now() end,
      waiting_retry_at = case when not p_sent then now() + interval '2 minutes' end
  where c.id = any(p_contacts) and c.waiting_since is not null and c.waiting_retry_at = p_lease;
$$;

revoke execute on function public.mark_waiting(uuid, text, timestamptz, int), public.finish_waiting_notices(uuid[], timestamptz, boolean) from public, anonymous, authenticated;
grant execute on function public.mark_waiting(uuid, text, timestamptz, int), public.finish_waiting_notices(uuid[], timestamptz, boolean) to service_role;
