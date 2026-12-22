-- 電子報：依標籤寄出、退訂、退信與檢舉自動停寄。和 LINE 群發共用 broadcasts。

-- 為什麼停止聯絡。opted_out_at 有值才算停止；重新同意時會一起清掉。
-- unreachable：這個信箱收不到信。別的商家的信被檢舉時也用這個，不透露粉絲在別處做了什麼。
alter table public.contact_points add column stop_reason text check (stop_reason in ('unsubscribed', 'bounced', 'complained', 'unreachable'));
create function public.clear_stop_reason()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.opted_out_at is null then
    new.stop_reason := null;
  end if;
  return new;
end;
$$;
create trigger contact_points_stop_reason before update of opted_out_at on public.contact_points
  for each row execute function public.clear_stop_reason();
-- 退信時要找出這個信箱在所有工作區的紀錄
create index contact_points_email_key_idx on public.contact_points (value_key) where kind = 'email';

-- 電子報上要寫的聯絡地址
alter table public.workspaces add column mail_address text check (char_length(mail_address) between 1 and 200);
grant update (mail_address) on public.workspaces to authenticated;

alter table public.broadcasts
  add column reply_to text,
  add column address text,
  add column bounced int not null default 0,
  add column complained int not null default 0,
  drop constraint broadcasts_status_check,
  add constraint broadcasts_status_check check (status in ('sending', 'done', 'failed', 'stopped'));
alter table public.broadcast_recipients
  drop constraint broadcast_recipients_status_check,
  add constraint broadcast_recipients_status_check check (status in ('queued', 'sending', 'sent', 'failed', 'skipped', 'bounced', 'complained')),
  -- 第一次可能已經交給對方的時間。重送代碼只有 24 小時有效，從這裡算。
  add column first_tried_at timestamptz;

-- 退信或檢舉太多而暫停寄信的工作區。平台管理員確認後才恢復。
create table public.email_pauses (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  reason text not null check (reason in ('bounced', 'complained')),
  paused_at timestamptz not null default now(),
  released_at timestamptz,
  -- 已經通知擁有者或平台管理員；沒寄成功的由排程再試
  notified_at timestamptz
);
alter table public.email_pauses enable row level security;
revoke all on public.email_pauses from anonymous, authenticated;
grant select on public.email_pauses to authenticated;
grant all on public.email_pauses to service_role;
create policy email_pauses_select on public.email_pauses for select to authenticated using (public.is_member(workspace_id));

-- 名單、寄信額度與暫停一起檢查。其餘和上一版相同。
drop function public.create_broadcast(uuid, uuid, uuid, text, uuid, text, text, text, jsonb, int, int);
create function public.create_broadcast(
  p_id uuid, p_workspace uuid, p_user uuid, p_kind text, p_channel uuid, p_tag text,
  p_subject text, p_body text, p_button jsonb, p_expected int, p_batch int,
  -- 電子報：這個月最多幾封（null 是不限）、從什麼時候開始算、信上的寄件資料
  p_limit int default null, p_since timestamptz default null, p_reply_to text default null, p_address text default null
)
returns table (result text, total int)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_points uuid[];
  v_total int;
begin
  -- 同一個工作區一次只處理一個送出，兩個分頁同時按也不會互相蓋到
  perform 1 from public.workspaces w where w.id = p_workspace for no key update;
  select b.total into v_total from public.broadcasts b where b.id = p_id and b.workspace_id = p_workspace;
  if found then
    return query select 'exists'::text, v_total;
    return;
  end if;
  if p_kind = 'line' and not exists (
    select 1 from public.channels c
    where c.id = p_channel and c.workspace_id = p_workspace and c.platform = 'line' and c.status = 'connected'
  ) then
    return query select 'channel'::text, 0;
    return;
  end if;
  if p_kind = 'email' and exists (select 1 from public.email_pauses e where e.workspace_id = p_workspace and e.released_at is null) then
    return query select 'paused'::text, 0;
    return;
  end if;
  select coalesce(array_agg(a.contact_point_id order by a.contact_point_id), '{}') into v_points
  from public.broadcast_audience(p_workspace, p_kind, p_channel, p_tag) a;
  v_total := cardinality(v_points);
  if v_total = 0 then
    return query select 'empty'::text, 0;
    return;
  end if;
  if v_total > p_expected then
    return query select 'changed'::text, v_total;
    return;
  end if;
  if p_kind = 'email' and p_limit is not null and v_total + (
    select coalesce(sum(b.total), 0) from public.broadcasts b where b.workspace_id = p_workspace and b.kind = 'email' and b.created_at >= p_since
  ) > p_limit then
    return query select 'limit'::text, v_total;
    return;
  end if;
  insert into public.broadcasts (id, workspace_id, kind, channel_id, tag, subject, body, button, total, created_by, reply_to, address)
  values (p_id, p_workspace, p_kind, case when p_kind = 'line' then p_channel end, p_tag, p_subject, p_body, p_button, v_total, p_user, p_reply_to, p_address);
  insert into public.broadcast_recipients (broadcast_id, workspace_id, contact_point_id, batch)
  select p_id, p_workspace, x.point, (x.n - 1) / p_batch
  from unnest(v_points) with ordinality as x (point, n);
  return query select 'created'::text, v_total;
end;
$$;

create or replace function public.finish_broadcast_batch(p_broadcast uuid, p_batch int, p_result text, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int;
  v_stopped boolean;
begin
  select b.status = 'stopped' into v_stopped from public.broadcasts b where b.id = p_broadcast for update;
  if v_stopped and p_result in ('retry', 'wait', 'split') then
    -- 已經按了停止，這一批沒寄成功就不再試
    update public.broadcast_recipients r set status = 'skipped'
    where r.broadcast_id = p_broadcast and r.batch = p_batch and r.status = 'sending';
    return;
  end if;
  if p_result = 'sent' then
    with done as (
      update public.broadcast_recipients r set status = 'sent'
      where r.broadcast_id = p_broadcast and r.batch = p_batch and r.status = 'sending'
      returning r.contact_point_id
    ), logged as (
      insert into public.messages (workspace_id, channel_id, contact_id, direction, kind, body, payload, source, status, sent_at)
      select b.workspace_id, b.channel_id, cp.contact_id, 'out', 'dm', b.body,
             case when b.button is null then '{}'::jsonb else jsonb_build_object('buttons', jsonb_build_array(b.button || '{"type":"url"}'::jsonb)) end,
             'broadcast', case when ch.mode = 'simulated' then 'simulated' else 'sent' end, now()
      from done d
      join public.contact_points cp on cp.id = d.contact_point_id
      join public.broadcasts b on b.id = p_broadcast
      join public.channels ch on ch.id = b.channel_id
      where b.kind = 'line'
    )
    select count(*) into v_count from done;
    update public.broadcasts b set sent = b.sent + v_count, error = case when b.failed > 0 or v_stopped then b.error end where b.id = p_broadcast;
  elsif p_result = 'retry' then
    update public.broadcast_recipients r set status = 'queued'
    where r.broadcast_id = p_broadcast and r.batch = p_batch and r.status = 'sending';
    update public.broadcasts b set error = left(p_error, 500) where b.id = p_broadcast;
  elsif p_result = 'wait' then
    -- 寄信服務今天的額度用完：確定沒有寄出，一小時後再試，不算一次失敗
    update public.broadcast_recipients r set status = 'queued', attempts = greatest(r.attempts - 1, 0), sending_at = now() + interval '1 hour',
      first_tried_at = case when r.attempts > 1 then r.first_tried_at end
    where r.broadcast_id = p_broadcast and r.batch = p_batch and r.status = 'sending';
    update public.broadcasts b set error = left(p_error, 500) where b.id = p_broadcast;
  elsif p_result = 'split' then
    -- 這一批裡有對方不收的地址，整批都沒寄：對半拆成兩批再寄，最後只有那個地址失敗
    update public.broadcast_recipients r set status = 'queued', attempts = 0, sending_at = null, first_tried_at = null, batch = m.next + (x.n % 2)
    from (
      select q.contact_point_id, row_number() over (order by q.contact_point_id) as n from public.broadcast_recipients q
      where q.broadcast_id = p_broadcast and q.batch = p_batch and q.status = 'sending'
    ) x, (select max(q.batch) + 1 as next from public.broadcast_recipients q where q.broadcast_id = p_broadcast) m
    where r.broadcast_id = p_broadcast and r.contact_point_id = x.contact_point_id;
  else
    update public.broadcast_recipients r set status = 'failed'
    where r.broadcast_id = p_broadcast
      and ((r.batch = p_batch and r.status = 'sending') or (p_result = 'stop' and r.status = 'queued'));
    get diagnostics v_count = row_count;
    update public.broadcasts b set failed = b.failed + v_count, error = left(p_error, 500) where b.id = p_broadcast;
  end if;
  perform public.settle_broadcast(p_broadcast);
end;
$$;

create index broadcast_recipients_tried_idx on public.broadcast_recipients (first_tried_at) where first_tried_at is not null;

-- 認領下一批。鎖到之後再確認一次；p_daily 是全平台一天最多送幾位（寄信服務的一天從世界標準時間 0 點算）。
drop function public.claim_broadcast_batch(text);
create function public.claim_broadcast_batch(p_kind text, p_daily int default null)
returns table (broadcast_id uuid, batch int, attempts int, contact_point_ids uuid[], recipients text[], first_tried_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_broadcast uuid;
  v_batch int;
  v_used int;
begin
  -- 收件人都刪掉了（例如移除官方帳號），沒有東西可以送
  perform public.settle_broadcast(b.id) from public.broadcasts b
  where b.status = 'sending' and b.kind = p_kind
    and not exists (select 1 from public.broadcast_recipients r where r.broadcast_id = b.id and r.status in ('queued', 'sending'));
  for i in 1..20 loop
    select b.id, x.batch into v_broadcast, v_batch
    from public.broadcasts b
    cross join lateral (
      select r.batch from public.broadcast_recipients r
      where r.broadcast_id = b.id
        and ((r.status = 'queued' and (r.sending_at is null or r.sending_at < now() - interval '2 minutes'))
          or (r.status = 'sending' and r.sending_at < now() - interval '5 minutes'))
      order by r.batch limit 1
    ) x
    where b.status = 'sending' and b.kind = p_kind
    order by b.touched_at
    limit 1
    for update of b skip locked;
    if not found then
      return;
    end if;
    -- 鎖到的時候，這一批可能剛被別的程序認領走
    perform 1 from public.broadcast_recipients r
    where r.broadcast_id = v_broadcast and r.batch = v_batch
      and ((r.status = 'queued' and (r.sending_at is null or r.sending_at < now() - interval '2 minutes'))
        or (r.status = 'sending' and r.sending_at < now() - interval '5 minutes'));
    if not found then
      continue;
    end if;
    if p_daily is not null then
      perform pg_advisory_xact_lock(hashtext('broadcast-daily'));
      select count(*) into v_used from public.broadcast_recipients r join public.broadcasts b on b.id = r.broadcast_id
      where b.kind = p_kind and r.first_tried_at >= date_trunc('day', now(), 'UTC') and (r.broadcast_id, r.batch) <> (v_broadcast, v_batch);
      if v_used > 0 and v_used + (select count(*) from public.broadcast_recipients r where r.broadcast_id = v_broadcast and r.batch = v_batch and r.status in ('queued', 'sending')) > p_daily then
        update public.broadcasts b set error = '今天的寄信量滿了，明天會自動接著寄' where b.id = v_broadcast;
        return;
      end if;
    end if;
    update public.broadcasts b set touched_at = clock_timestamp() where b.id = v_broadcast;

    update public.broadcast_recipients r set status = 'skipped'
    from public.contact_points cp
    left join public.contacts c on c.id = cp.contact_id
    where r.broadcast_id = v_broadcast and r.batch = v_batch and r.status in ('queued', 'sending')
      and cp.id = r.contact_point_id and (cp.opted_out_at is not null or (cp.kind = 'line' and c.is_follower is false));

    return query
      with taken as (
        update public.broadcast_recipients r set status = 'sending', attempts = r.attempts + 1, sending_at = now(), first_tried_at = coalesce(r.first_tried_at, now())
        where r.broadcast_id = v_broadcast and r.batch = v_batch and r.status in ('queued', 'sending')
        returning r.contact_point_id, r.attempts, r.first_tried_at
      )
      select v_broadcast, v_batch, max(t.attempts), array_agg(cp.id order by cp.id), array_agg(coalesce(c.external_user_id, cp.value) order by cp.id), min(t.first_tried_at)
      from taken t
      join public.contact_points cp on cp.id = t.contact_point_id
      left join public.contacts c on c.id = cp.contact_id
      having count(*) > 0;
    if found then
      return;
    end if;
    -- 這一批的人都跳過了，看下一批
    perform public.settle_broadcast(v_broadcast);
  end loop;
end;
$$;


-- 交給對方之前最後看一次：領到之後才退訂的人、已經按下停止的，都不送。回傳還可以送的人。
create function public.confirm_broadcast_batch(p_broadcast uuid, p_batch int)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_points uuid[];
begin
  update public.broadcast_recipients r set status = 'skipped'
  from public.contact_points cp, public.broadcasts b
  where r.broadcast_id = p_broadcast and r.batch = p_batch and r.status = 'sending'
    and cp.id = r.contact_point_id and b.id = p_broadcast
    and (cp.opted_out_at is not null or b.status <> 'sending');
  select coalesce(array_agg(r.contact_point_id), '{}') into v_points
  from public.broadcast_recipients r where r.broadcast_id = p_broadcast and r.batch = p_batch and r.status = 'sending';
  if v_points = '{}' then
    perform public.settle_broadcast(p_broadcast);
  end if;
  return v_points;
end;
$$;

-- 全部的人都有結果時結束。一個都沒送到時寫明原因，不能顯示成已送出。
create or replace function public.settle_broadcast(p_broadcast uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.broadcasts b
  set status = case when b.sent > 0 then 'done' when b.failed > 0 then 'failed' else 'stopped' end,
      error = case
        when b.kind = 'line' and b.channel_id is null and b.sent < b.total then 'LINE 官方帳號已經移除，還沒傳的就不傳了'
        when b.sent = 0 and b.failed = 0 then '這些粉絲在送出前都退出或封鎖了'
        else b.error
      end,
      finished_at = now()
  where b.id = p_broadcast and b.status = 'sending'
    and not exists (select 1 from public.broadcast_recipients r where r.broadcast_id = b.id and r.status in ('queued', 'sending'));
$$;

-- 還沒送的都不送了。已經交給寄信服務的收不回來。
create function public.stop_broadcast(p_workspace uuid, p_broadcast uuid, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.broadcasts b where b.id = p_broadcast and b.workspace_id = p_workspace and b.status = 'sending' for update;
  if not found then
    return;
  end if;
  update public.broadcast_recipients r set status = 'skipped' where r.broadcast_id = p_broadcast and r.status = 'queued';
  update public.broadcasts b set status = 'stopped', error = p_error, finished_at = now() where b.id = p_broadcast;
end;
$$;

-- 退訂
create function public.unsubscribe(p_point uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.contact_points cp set opted_out_at = now(), stop_reason = 'unsubscribed'
  where cp.id = p_point and cp.kind = 'email' and cp.opted_out_at is null;
$$;

-- 寄信服務回報退信、檢舉或停寄。這個信箱在每個工作區都停寄；比例太高時暫停那個工作區的寄信並回傳它的編號。
create function public.record_email_event(p_email_key text, p_event text, p_at timestamptz, p_broadcast uuid, p_point uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_tried timestamptz;
  v_workspace uuid;
  v_since timestamptz;
  v_reason text;
  v_new text := case p_event when 'suppressed' then 'failed' else p_event end;
begin
  -- 和建立電子報用同一把鎖：暫停的同時不會有新的送出去，同時來的兩個退信也不會各算各的
  select b.workspace_id into v_workspace from public.broadcasts b where b.id = p_broadcast and b.kind = 'email';
  perform 1 from public.workspaces w where w.id = v_workspace for no key update;

  update public.contact_points cp
  set opted_out_at = p_at, stop_reason = case when cp.workspace_id = v_workspace and p_event <> 'suppressed' then p_event else 'unreachable' end
  where cp.kind = 'email' and cp.value_key = p_email_key and cp.opted_out_at is null and cp.verified_at <= p_at;

  perform 1 from public.broadcasts b where b.id = p_broadcast and b.kind = 'email' for update;
  if not found then
    return null;
  end if;
  select r.status, r.first_tried_at into v_status, v_tried from public.broadcast_recipients r where r.broadcast_id = p_broadcast and r.contact_point_id = p_point for update;
  -- 同一個通知重送，或已經記過的，不重複算。
  -- 結果可能比「已送出」更早到；斷線後以為沒寄成功、或已經停止的，收到通知就代表其實寄了。
  if v_tried is null or v_status = v_new or v_status = 'complained' or (v_status = 'bounced' and p_event <> 'complained') then
    return null;
  end if;
  update public.broadcast_recipients r set status = v_new where r.broadcast_id = p_broadcast and r.contact_point_id = p_point;
  update public.broadcasts b
  set sent = b.sent + (v_new <> 'failed')::int - (v_status in ('sent', 'bounced'))::int,
      failed = b.failed + (v_new = 'failed')::int - (v_status = 'failed')::int,
      bounced = b.bounced + case when v_new = 'bounced' then 1 when v_status = 'bounced' then -1 else 0 end,
      complained = b.complained + case when v_new = 'complained' then 1 else 0 end
  where b.id = p_broadcast;
  perform public.settle_broadcast(p_broadcast);
  update public.broadcasts b set status = case when b.sent > 0 then 'done' else 'failed' end
  where b.id = p_broadcast and b.status in ('done', 'failed') and b.sent + b.failed > 0;

  -- 最近 30 天（恢復過的從恢復之後算）。門檻比寄信服務的上限（退信 4%、檢舉 0.08%）寬一點，但要累積幾件才算。
  select greatest(now() - interval '30 days', (select e.released_at from public.email_pauses e where e.workspace_id = v_workspace)) into v_since;
  select case
    when sum(b.complained) >= 3 and sum(b.complained) * 1000 >= sum(b.sent) then 'complained'
    when sum(b.bounced) >= 5 and sum(b.bounced) * 25 >= sum(b.sent) then 'bounced'
  end into v_reason
  from public.broadcasts b where b.workspace_id = v_workspace and b.kind = 'email' and b.created_at >= v_since;
  if v_reason is null then
    return null;
  end if;
  insert into public.email_pauses (workspace_id, reason) values (v_workspace, v_reason)
  on conflict (workspace_id) do update set reason = excluded.reason, paused_at = now(), released_at = null, notified_at = null
  where email_pauses.released_at is not null;
  if not found then
    return null;
  end if;
  perform public.stop_broadcast(v_workspace, b.id, '寄信已暫停')
  from public.broadcasts b where b.workspace_id = v_workspace and b.kind = 'email' and b.status = 'sending';
  return v_workspace;
end;
$$;

-- 這個月寄了幾封電子報（和建立時的算法相同）
create function public.monthly_emails(p_workspace uuid, p_since timestamptz)
returns bigint
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(b.total), 0)::bigint from public.broadcasts b
  where b.workspace_id = p_workspace and b.kind = 'email' and b.created_at >= p_since;
$$;

-- 通知用：工作區擁有者的登入信箱
create function public.workspace_owner_emails(p_workspace uuid)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select u.email from public.workspace_members m join accounts.users u on u.id = m.user_id
  where m.workspace_id = p_workspace and m.role = 'owner';
$$;

revoke execute on function
  public.clear_stop_reason(),
  public.create_broadcast(uuid, uuid, uuid, text, uuid, text, text, text, jsonb, int, int, int, timestamptz, text, text),
  public.stop_broadcast(uuid, uuid, text), public.unsubscribe(uuid),
  public.record_email_event(text, text, timestamptz, uuid, uuid), public.workspace_owner_emails(uuid),
  public.claim_broadcast_batch(text, int), public.confirm_broadcast_batch(uuid, int), public.monthly_emails(uuid, timestamptz)
from public, anonymous, authenticated;
grant execute on function public.monthly_emails(uuid, timestamptz) to authenticated, service_role;
grant execute on function
  public.create_broadcast(uuid, uuid, uuid, text, uuid, text, text, text, jsonb, int, int, int, timestamptz, text, text),
  public.stop_broadcast(uuid, uuid, text), public.unsubscribe(uuid),
  public.record_email_event(text, text, timestamptz, uuid, uuid), public.workspace_owner_emails(uuid),
  public.claim_broadcast_batch(text, int), public.confirm_broadcast_batch(uuid, int)
to service_role;
