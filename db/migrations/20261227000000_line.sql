-- LINE 官方帳號：收發訊息、記住好友狀態。LINE 好友算一位可以聯絡的粉絲。

alter table public.channels
  drop constraint channels_platform_check,
  add constraint channels_platform_check check (platform in ('instagram', 'facebook', 'line'));
alter table public.webhook_events
  drop constraint webhook_events_platform_check,
  add constraint webhook_events_platform_check check (platform in ('instagram', 'facebook', 'line')),
  drop constraint webhook_events_kind_check,
  add constraint webhook_events_kind_check check (kind in ('comment', 'message', 'postback', 'follow'));

-- 好友狀態最後一次改變的時間：事件晚到時，不會用舊的蓋掉新的。狀態本身放在 is_follower。
alter table public.contacts add column friend_changed_at timestamptz;

-- LINE 的聯絡方式跟著那個 LINE 帳號走：移除官方帳號，就不再算可以聯絡。
alter table public.contact_points
  add column contact_id uuid,
  add constraint contact_points_contact_fk foreign key (workspace_id, contact_id)
    references public.contacts (workspace_id, id) on delete cascade;
create index contact_points_contact_idx on public.contact_points (contact_id) where contact_id is not null;

-- 粉絲是從哪裡來的：活動頁記在 source_page_id；直接加 LINE 好友或傳 LINE 訊息進來的記成 line。
alter table public.people add column source text check (source in ('line'));

create or replace function public.fan_summary(p_workspace uuid, p_since timestamptz)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with reachable as (
    select p.id, p.first_reachable_at, p.source_page_id, case when p.source_page_id is null then p.source end as source
    from public.people p
    where p.workspace_id = p_workspace
      and exists (
        select 1 from public.contact_points cp
        where cp.person_id = p.id and cp.verified_at is not null and cp.opted_out_at is null
      )
  ),
  fresh as (select * from reachable r where r.first_reachable_at >= p_since),
  sources as (
    select f.source_page_id, f.source, a.title, count(*) as n
    from fresh f left join public.activity_pages a on a.id = f.source_page_id
    group by f.source_page_id, f.source, a.title
  )
  select jsonb_build_object(
    'total', (select count(*) from reachable),
    'fresh', (select count(*) from fresh),
    'sources', coalesce(
      (select jsonb_agg(jsonb_build_object('pageId', s.source_page_id, 'source', s.source, 'title', s.title, 'count', s.n) order by s.n desc, s.title)
       from sources s),
      '[]'::jsonb)
  );
$$;

-- 把 LINE 上的人登記成粉絲。p_friend：true 加好友、false 封鎖、null 只是傳了訊息。
create function public.line_fan(p_contact uuid, p_friend boolean, p_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact public.contacts;
  v_person uuid;
  v_blocked boolean;
begin
  select * into v_contact from public.contacts c where c.id = p_contact for update;
  if not found then
    return;
  end if;
  if p_friend is not null then
    if v_contact.friend_changed_at > p_at then
      return;
    end if;
    update public.contacts c set is_follower = p_friend, friend_changed_at = p_at where c.id = p_contact;
    v_contact.is_follower := p_friend;
  end if;
  v_blocked := v_contact.is_follower is false;
  v_person := v_contact.person_id;
  if v_person is null then
    -- 從來沒互動過就封鎖的人，不用登記。
    if v_blocked then
      return;
    end if;
    insert into public.people (workspace_id, source) values (v_contact.workspace_id, 'line') returning id into v_person;
    update public.contacts c set person_id = v_person where c.id = p_contact;
  end if;

  insert into public.contact_points (workspace_id, person_id, contact_id, kind, value, value_key, verified_at, opted_out_at)
  values (v_contact.workspace_id, v_person, p_contact, 'line', v_contact.external_user_id,
          v_contact.channel_id || ':' || v_contact.external_user_id, now(), case when v_blocked then now() end)
  on conflict (workspace_id, kind, value_key) do update
    set opted_out_at = case
      when p_friend then null
      when p_friend is false then coalesce(contact_points.opted_out_at, now())
      else contact_points.opted_out_at
    end;
  update public.people p
  set first_reachable_at = case when v_blocked then p.first_reachable_at else coalesce(p.first_reachable_at, now()) end,
      display_name = coalesce(p.display_name, left(nullif(v_contact.display_name, ''), 80))
  where p.id = v_person;
end;
$$;

-- 和第一則一起送出的後續訊息（同一次回覆的）。LINE 一次最多送 5 則而且只算一則額度，分開送會多花客戶的錢。
create function public.claim_message_batch(p_first uuid, p_limit integer)
returns setof public.messages
language sql
security definer
set search_path = ''
as $$
  update public.messages m
  set status = 'sending', attempts = m.attempts + 1, sending_at = now()
  where m.id in (
    select x.id
    from public.messages f
    join public.messages x on x.contact_id = f.contact_id and x.id <> f.id and x.status = 'queued'
      and x.payload ->> 'reply_to' = f.payload ->> 'reply_to'
    where f.id = p_first and f.status = 'sending'
    order by x.created_at, x.id
    limit p_limit
  )
  returning m.*;
$$;

-- 沒有任何聯絡方式、活動紀錄、社群帳號的粉絲不留：移除官方帳號或刪除對話後，名單不會剩下空殼。
create function public.drop_empty_person()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.people p
  where p.id = old.person_id
    and not exists (select 1 from public.contact_points x where x.person_id = p.id)
    and not exists (select 1 from public.page_entries x where x.person_id = p.id)
    and not exists (select 1 from public.contacts x where x.person_id = p.id);
  return null;
end;
$$;
create trigger contacts_drop_empty_person after delete on public.contacts
  for each row when (old.person_id is not null) execute function public.drop_empty_person();

revoke execute on function public.line_fan(uuid, boolean, timestamptz) from public, anonymous, authenticated;
revoke execute on function public.claim_message_batch(uuid, integer) from public, anonymous, authenticated;
revoke execute on function public.drop_empty_person() from public, anonymous, authenticated;
grant execute on function public.line_fan(uuid, boolean, timestamptz) to service_role;
grant execute on function public.claim_message_batch(uuid, integer) to service_role;
