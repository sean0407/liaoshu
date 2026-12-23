-- Threads：貼文回覆進收件匣，由真人公開回覆。
-- 回滾：先刪除 platform = 'threads' 的 channels 與 webhook_events，把兩個 check 改回沒有 'threads' 的版本，
--   drop function public.send_public_reply(uuid, uuid, uuid, text); 再重新執行 20261226000000_comment_pages.sql 裡的 comment_log。

alter table public.channels
  drop constraint channels_platform_check,
  add constraint channels_platform_check check (platform in ('instagram', 'facebook', 'line', 'threads'));
alter table public.webhook_events
  drop constraint webhook_events_platform_check,
  add constraint webhook_events_platform_check check (platform in ('instagram', 'facebook', 'line', 'threads'));

-- 真人公開回覆粉絲的某一則回覆。回傳 'sent'、'missing'（那一則不在了）或 'busy'（對同一則的上一個回覆還在送，再送會貼出兩則）。
-- 回的是最新那則時，才從「等你回覆」移除：寫到一半粉絲又回了一則，就繼續排著。
create function public.send_public_reply(p_workspace uuid, p_contact uuid, p_message uuid, p_body text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_channel uuid;
  v_target public.messages;
begin
  select c.channel_id into v_channel
  from public.contacts c join public.channels ch on ch.id = c.channel_id and ch.platform = 'threads'
  where c.id = p_contact and c.workspace_id = p_workspace
  for update of c;
  if not found then
    return 'missing';
  end if;
  select m.* into v_target from public.messages m
  where m.id = p_message and m.contact_id = p_contact and m.direction = 'in' and m.kind = 'comment';
  if not found or v_target.external_id is null then
    return 'missing';
  end if;
  if exists (
    select 1 from public.messages m
    where m.contact_id = p_contact and m.direction = 'out' and m.kind = 'public_reply' and m.status in ('held', 'queued', 'sending')
      and m.payload ->> 'comment_id' = v_target.external_id
  ) then
    return 'busy';
  end if;
  update public.contacts c set waiting_since = null, waiting_reason = null, waiting_notified_at = null
  where c.id = p_contact and not exists (
    select 1 from public.messages m
    where m.contact_id = p_contact and m.direction = 'in' and m.kind = 'comment' and m.id <> p_message and m.created_at > v_target.created_at
  );
  insert into public.messages (workspace_id, channel_id, contact_id, direction, kind, body, payload, source, status)
  values (p_workspace, v_channel, p_contact, 'out', 'public_reply', p_body, jsonb_build_object('comment_id', v_target.external_id), 'agent', 'queued');
  return 'sent';
end;
$$;
revoke all on function public.send_public_reply(uuid, uuid, uuid, text) from public, anonymous, authenticated;
grant execute on function public.send_public_reply(uuid, uuid, uuid, text) to service_role;

create or replace view public.comment_log with (security_invoker = true) as
select
  m.id, m.workspace_id, m.channel_id, m.contact_id, m.campaign_id, m.body, m.created_at,
  m.payload ->> 'post_id' as post_id,
  m.result_note as note,
  r.public_status, r.public_error, r.private_status, r.private_error,
  case
    when m.result = 'failed' or r.failed then 'failed'
    when m.result is null or r.waiting then 'waiting'
    when m.result = 'skipped' then 'skipped'
    else 'done'
  end as state,
  coalesce(m.created_at > now() - interval '7 days' and (m.result = 'failed' or r.retryable), false) as can_retry
from public.messages m
left join lateral (
  select
    max(o.status) filter (where o.kind = 'public_reply') as public_status,
    max(o.error) filter (where o.kind = 'public_reply') as public_error,
    max(o.status) filter (where o.kind = 'private_reply') as private_status,
    max(o.error) filter (where o.kind = 'private_reply') as private_error,
    bool_or(o.status = 'failed') as failed,
    bool_or(o.status in ('held', 'queued', 'sending')) as waiting,
    bool_or(o.status = 'failed' and (o.kind = 'private_reply' or not o.unsure)) as retryable
  from public.messages o
  where o.contact_id = m.contact_id and o.direction = 'out' and o.kind in ('public_reply', 'private_reply')
    and o.payload ->> 'comment_id' = m.external_id
) r on true
where m.kind = 'comment' and m.direction = 'in'
  -- Threads 的回覆由真人在收件匣處理，不算在自動留言回覆裡
  and not exists (select 1 from public.channels ch where ch.id = m.channel_id and ch.platform = 'threads');
