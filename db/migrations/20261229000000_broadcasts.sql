-- 發消息：依標籤一次傳給很多位粉絲。LINE 與 Email 共用。
-- 收件人在確認送出的那一刻就固定下來，每個人在同一次消息裡只有一筆，重試也不會多送。

create table public.broadcasts (
  -- 由畫面產生，同一次送出重按也只會有一筆
  id uuid primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  kind text not null check (kind in ('line', 'email')),
  channel_id uuid,
  -- 只傳給貼了這個標籤的人；空的是全部
  tag text check (char_length(tag) between 1 and 200),
  subject text check (char_length(subject) between 1 and 150),
  body text not null check (char_length(body) between 1 and 5000),
  -- { title, url }
  button jsonb,
  status text not null default 'sending' check (status in ('sending', 'done', 'failed')),
  total int not null check (total > 0),
  sent int not null default 0,
  failed int not null default 0,
  error text,
  created_by uuid,
  created_at timestamptz not null default now(),
  -- 上次處理的時間，多個商家同時發送時輪流處理
  touched_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (workspace_id, id),
  foreign key (workspace_id, channel_id) references public.channels (workspace_id, id) on delete set null (channel_id),
  check (kind = 'line' or subject is not null)
);
create index broadcasts_workspace_idx on public.broadcasts (workspace_id, created_at desc);
create index broadcasts_sending_idx on public.broadcasts (touched_at) where status = 'sending';

create table public.broadcast_recipients (
  broadcast_id uuid not null,
  workspace_id uuid not null,
  contact_point_id uuid not null references public.contact_points (id) on delete cascade,
  -- 一起送出的一批。LINE 一批最多 500 人，重送時用同一個代碼，LINE 只會收一次。
  batch int not null,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'skipped')),
  attempts int not null default 0,
  sending_at timestamptz,
  primary key (broadcast_id, contact_point_id),
  foreign key (workspace_id, broadcast_id) references public.broadcasts (workspace_id, id) on delete cascade
);
create index broadcast_recipients_open_idx on public.broadcast_recipients (broadcast_id, batch) where status in ('queued', 'sending');
create index broadcast_recipients_point_idx on public.broadcast_recipients (contact_point_id);

alter table public.broadcasts enable row level security;
alter table public.broadcast_recipients enable row level security;
revoke all on public.broadcasts, public.broadcast_recipients from anonymous, authenticated;
grant select on public.broadcasts to authenticated;
grant all on public.broadcasts, public.broadcast_recipients to service_role;
create policy broadcasts_select on public.broadcasts for select to authenticated using (public.is_member(workspace_id));

-- 收件匣裡也看得到群發的內容
alter table public.messages drop constraint messages_source_check;
alter table public.messages add constraint messages_source_check
  check (source in ('user', 'campaign', 'flow', 'ai', 'agent', 'system', 'broadcast'));

-- 符合條件、現在聯絡得到的人。用登入者的身分查，看不到別的工作區。
create function public.broadcast_audience(p_workspace uuid, p_kind text, p_channel uuid, p_tag text)
returns table (contact_point_id uuid, person_id uuid)
language sql
stable
set search_path = ''
as $$
  select distinct on (cp.person_id) cp.id, cp.person_id
  from public.contact_points cp
  join public.people p on p.workspace_id = cp.workspace_id and p.id = cp.person_id
  left join public.contacts c on c.workspace_id = cp.workspace_id and c.id = cp.contact_id
  where cp.workspace_id = p_workspace and cp.kind = p_kind
    and cp.verified_at is not null and cp.opted_out_at is null
    and (p_tag is null or p_tag = any (p.tags))
    and (p_kind <> 'line' or (c.channel_id = p_channel and c.is_follower is not false))
  order by cp.person_id, cp.created_at desc, cp.id;
$$;

-- 確認送出：固定收件人名單。result：created、exists（同一次重按）、changed（人數比確認時多，要重新確認）、empty、channel。
create function public.create_broadcast(
  p_id uuid, p_workspace uuid, p_user uuid, p_kind text, p_channel uuid, p_tag text,
  p_subject text, p_body text, p_button jsonb, p_expected int, p_batch int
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
  insert into public.broadcasts (id, workspace_id, kind, channel_id, tag, subject, body, button, total, created_by)
  values (p_id, p_workspace, p_kind, case when p_kind = 'line' then p_channel end, p_tag, p_subject, p_body, p_button, v_total, p_user);
  insert into public.broadcast_recipients (broadcast_id, workspace_id, contact_point_id, batch)
  select p_id, p_workspace, x.point, (x.n - 1) / p_batch
  from unnest(v_points) with ordinality as x (point, n);
  return query select 'created'::text, v_total;
end;
$$;

-- 全部的人都有結果時，標記為完成。
create function public.settle_broadcast(p_broadcast uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.broadcasts b
  set status = case when b.sent > 0 or b.failed = 0 then 'done' else 'failed' end, finished_at = now()
  where b.id = p_broadcast and b.status = 'sending'
    and not exists (select 1 from public.broadcast_recipients r where r.broadcast_id = b.id and r.status in ('queued', 'sending'));
$$;

-- 領一批來送。確認之後才退出或封鎖的人這時會跳過。
-- 送到一半就中斷的（超過 5 分鐘）可以再領：LINE 用固定代碼，重送不會重複收到。
create function public.claim_broadcast_batch(p_kind text)
returns table (broadcast_id uuid, batch int, attempts int, contact_point_ids uuid[], recipients text[])
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_broadcast uuid;
  v_batch int;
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
    update public.broadcasts b set touched_at = clock_timestamp() where b.id = v_broadcast;

    update public.broadcast_recipients r set status = 'skipped'
    from public.contact_points cp
    left join public.contacts c on c.id = cp.contact_id
    where r.broadcast_id = v_broadcast and r.batch = v_batch and r.status in ('queued', 'sending')
      and cp.id = r.contact_point_id and (cp.opted_out_at is not null or (cp.kind = 'line' and c.is_follower is false));

    return query
      with taken as (
        update public.broadcast_recipients r set status = 'sending', attempts = r.attempts + 1, sending_at = now()
        where r.broadcast_id = v_broadcast and r.batch = v_batch and r.status in ('queued', 'sending')
        returning r.contact_point_id, r.attempts
      )
      select v_broadcast, v_batch, max(t.attempts), array_agg(cp.id order by cp.id), array_agg(coalesce(c.external_user_id, cp.value) order by cp.id)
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

-- 寫回一批的結果。p_result：sent、retry（稍後再試）、failed（這一批送不出去）、stop（整次都不用再試）。
create function public.finish_broadcast_batch(p_broadcast uuid, p_batch int, p_result text, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  perform 1 from public.broadcasts b where b.id = p_broadcast for update;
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
    update public.broadcasts b set sent = b.sent + v_count, error = case when b.failed > 0 then b.error end where b.id = p_broadcast;
  elsif p_result = 'retry' then
    update public.broadcast_recipients r set status = 'queued'
    where r.broadcast_id = p_broadcast and r.batch = p_batch and r.status = 'sending';
    update public.broadcasts b set error = left(p_error, 500) where b.id = p_broadcast;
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

revoke execute on function
  public.broadcast_audience(uuid, text, uuid, text),
  public.create_broadcast(uuid, uuid, uuid, text, uuid, text, text, text, jsonb, int, int),
  public.settle_broadcast(uuid), public.claim_broadcast_batch(text),
  public.finish_broadcast_batch(uuid, int, text, text)
from public, anonymous, authenticated;
grant execute on function public.broadcast_audience(uuid, text, uuid, text) to authenticated, service_role;
grant execute on function
  public.create_broadcast(uuid, uuid, uuid, text, uuid, text, text, text, jsonb, int, int),
  public.settle_broadcast(uuid), public.claim_broadcast_batch(text),
  public.finish_broadcast_batch(uuid, int, text, text)
to service_role;
