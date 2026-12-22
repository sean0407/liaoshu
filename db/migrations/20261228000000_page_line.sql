-- 活動頁可以用 LINE 領取：粉絲把一次性代碼從自己的 LINE 傳給官方帳號，就算本人確認。
-- 代碼只存雜湊、30 分鐘內有效、只能用一次。

-- 這個活動用哪個 LINE 官方帳號；空的就是只用 Email。帳號被移除時自動退回 Email。
alter table public.activity_pages
  add column line_channel_id uuid,
  add constraint activity_pages_line_channel_fk foreign key (workspace_id, line_channel_id)
    references public.channels (workspace_id, id) on delete set null (line_channel_id);
create index activity_pages_line_channel_idx on public.activity_pages (line_channel_id) where line_channel_id is not null;
grant update (line_channel_id) on public.activity_pages to authenticated;

alter table public.page_entries
  alter column email drop not null,
  alter column email_key drop not null,
  alter column token_hash drop not null,
  add column line_code_hash text unique,
  add column line_code_at timestamptz,
  add column line_contact_id uuid,
  add constraint page_entries_line_contact_fk foreign key (workspace_id, line_contact_id)
    references public.contacts (workspace_id, id) on delete set null (line_contact_id),
  add constraint page_entries_way_check check (
    (email is null) = (email_key is null) and (email is null) = (token_hash is null)
    and (email is not null or line_code_at is not null)
  );
create index page_entries_line_contact_idx on public.page_entries (line_contact_id) where line_contact_id is not null;

-- 只能選自己工作區裡真實的 LINE 官方帳號。
create function public.guard_page_line()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.line_channel_id is not null and not exists (
    select 1 from public.channels c
    where c.id = new.line_channel_id and c.workspace_id = new.workspace_id and c.platform = 'line' and c.mode = 'live'
  ) then
    raise exception 'not_line_channel';
  end if;
  return new;
end;
$$;
create trigger activity_pages_line before insert or update of line_channel_id, workspace_id on public.activity_pages
  for each row execute function public.guard_page_line();

-- 同一個人用 Email 和 LINE 各參加一次，還是一位。
create or replace function public.page_entry_counts(p_workspace uuid)
returns table (page_id uuid, total bigint)
language sql
stable
set search_path = ''
as $$
  select e.page_id, count(distinct e.person_id)
  from public.page_entries e
  where e.workspace_id = p_workspace and e.confirmed_at is not null
  group by e.page_id;
$$;

-- 把 p_from 併進 p_into。只在兩邊都由本人證明過、而且不會互相矛盾時才併；不能併就回傳 false，兩位都不動。
create function public.merge_people(p_from uuid, p_into uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from public.people;
  v_into public.people;
begin
  if p_from = p_into then
    return true;
  end if;
  -- 固定照編號順序鎖，兩邊同時合併才不會互相卡死。
  perform 1 from public.people p where p.id in (p_from, p_into) order by p.id for update;
  select * into v_from from public.people p where p.id = p_from;
  select * into v_into from public.people p where p.id = p_into;
  if v_from.id is null or v_into.id is null or v_from.workspace_id <> v_into.workspace_id then
    return false;
  end if;
  -- 兩邊各有不同的信箱，或在同一個官方帳號各有一個 LINE：可能是兩個人，不併。
  if exists (
    select 1 from public.contact_points x join public.contact_points y on y.kind = x.kind
    where x.person_id = p_from and y.person_id = p_into
      and (x.kind = 'email' or split_part(x.value_key, ':', 1) = split_part(y.value_key, ':', 1))
  ) then
    return false;
  end if;
  -- 兩邊都在同一個抽獎得過獎：紀錄不能改，不併。
  if exists (
    select 1 from public.page_draw_winners x join public.page_draw_winners y on y.page_id = x.page_id
    where x.person_id = p_from and y.person_id = p_into
  ) then
    return false;
  end if;

  update public.contacts c set person_id = p_into where c.person_id = p_from;
  update public.contact_points cp set person_id = p_into where cp.person_id = p_from;
  update public.page_entries e set person_id = p_into where e.person_id = p_from;
  update public.page_draw_winners w set person_id = p_into where w.person_id = p_from;
  update public.people p
  set display_name = coalesce(v_into.display_name, v_from.display_name),
      tags = (
        select coalesce(array_agg(t.tag order by t.pos), '{}')
        from (
          select u.tag, min(u.pos) as pos
          from unnest(v_into.tags || v_from.tags) with ordinality as u (tag, pos)
          group by u.tag
        ) t
      ),
      -- 來源跟著最早能聯絡到他的那一次
      source_page_id = case when v_from.first_reachable_at < v_into.first_reachable_at then v_from.source_page_id else v_into.source_page_id end,
      source = case when v_from.first_reachable_at < v_into.first_reachable_at then v_from.source else v_into.source end,
      first_reachable_at = least(v_into.first_reachable_at, v_from.first_reachable_at)
  where p.id = p_into;
  delete from public.people p where p.id = p_from;
  return true;
end;
$$;

-- 粉絲從 LINE 傳來代碼。p_at 是 LINE 記錄的傳訊時間。
-- confirmed 完成參加、linked 接到已經用 Email 參加的那一位、separate 有矛盾所以分開記、
-- already 之前就完成了、used 代碼被別人用過、expired、closed 抽獎已截止、not_found 不是我們的代碼。
create function public.confirm_line_entry(p_contact uuid, p_code_hash text, p_at timestamptz)
returns table (result text, entry_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_contact public.contacts;
  v_entry public.page_entries;
  v_kind text;
  v_ends timestamptz;
  v_merged boolean;
begin
  -- 代碼要傳給同一個商家的官方帳號才算
  select e.* into v_entry
  from public.page_entries e
  join public.contacts c on c.id = p_contact and c.workspace_id = e.workspace_id
  join public.channels ch on ch.id = c.channel_id and ch.platform = 'line'
  where e.line_code_hash = p_code_hash;
  if not found then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  -- 順序和 confirm_page_entry 一樣：先鎖活動，再鎖人。
  select a.content ->> 'kind', a.ends_at into v_kind, v_ends
  from public.activity_pages a where a.id = v_entry.page_id for share;
  if v_entry.email_key is not null then
    perform pg_advisory_xact_lock(hashtextextended('person:' || v_entry.workspace_id || ':email:' || v_entry.email_key, 0));
  end if;
  select * into v_contact from public.contacts c where c.id = p_contact for update;
  select * into v_entry from public.page_entries e where e.id = v_entry.id for update;
  if v_entry.id is null or v_contact.person_id is null then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  if v_entry.line_contact_id is not null then
    return query select case when v_entry.line_contact_id = p_contact then 'already' else 'used' end, v_entry.id;
    return;
  end if;
  if p_at > v_entry.line_code_at + interval '30 minutes' then
    return query select 'expired'::text, v_entry.id;
    return;
  end if;

  -- 用完就作廢；重新同意接收 LINE 消息（之後才退出的不算）。
  update public.contact_points cp
  set opted_out_at = null
  where cp.contact_id = p_contact and cp.opted_out_at < v_entry.line_code_at and v_contact.is_follower is distinct from false;

  if v_entry.confirmed_at is not null then
    -- 已經用 Email 確認過的人，在領取頁拿到這個代碼：兩邊是同一個人。
    v_merged := public.merge_people(v_contact.person_id, v_entry.person_id);
    update public.page_entries e set line_contact_id = p_contact where e.id = v_entry.id;
    return query select case when v_merged then 'linked' else 'separate' end, v_entry.id;
    return;
  end if;

  if v_kind = 'draw' and v_ends <= clock_timestamp() then
    return query select 'closed'::text, v_entry.id;
    return;
  end if;
  if exists (
    select 1 from public.page_entries e
    where e.page_id = v_entry.page_id and e.person_id = v_contact.person_id and e.confirmed_at is not null
  ) then
    update public.page_entries e set line_contact_id = p_contact where e.id = v_entry.id;
    return query select 'already'::text, v_entry.id;
    return;
  end if;

  update public.people p
  set tags = (
        select coalesce(array_agg(t.tag order by t.pos), '{}')
        from (
          select u.tag, min(u.pos) as pos
          from unnest(p.tags || v_entry.tags) with ordinality as u (tag, pos)
          group by u.tag
        ) t
      ),
      -- 按了這個活動的按鈕之後才變成好友的，算這個活動帶來的
      source_page_id = case when p.source = 'line' and p.first_reachable_at >= v_entry.line_code_at then v_entry.page_id else p.source_page_id end,
      source = case when p.source = 'line' and p.first_reachable_at >= v_entry.line_code_at then null else p.source end
  where p.id = v_contact.person_id;
  update public.page_entries e
  set confirmed_at = now(), person_id = v_contact.person_id, line_contact_id = p_contact
  where e.id = v_entry.id;

  -- 從留言後的私訊過來的：把留言的帳號也接到同一位。已經接到別人的不改。
  if v_entry.contact_id is not null then
    update public.contacts c set person_id = v_contact.person_id
    where c.id = v_entry.contact_id and c.workspace_id = v_entry.workspace_id and c.person_id is null;
  end if;
  return query select 'confirmed'::text, v_entry.id;
end;
$$;

-- 已經用 LINE 參加過、又把這個信箱接在同一位的人，不會多一次機會。其餘和上一版相同。
create or replace function public.confirm_page_entry(p_token_hash text, p_slug text)
returns table (result text, page_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_entry public.page_entries;
  v_person uuid;
  v_kind text;
  v_ends timestamptz;
  v_done boolean;
begin
  -- 網址上的活動要和這封信的活動相同，粉絲看到的主辦人才會是實際收到資料的人。
  select e.* into v_entry
  from public.page_entries e join public.activity_pages a on a.id = e.page_id
  where e.token_hash = p_token_hash and a.slug = p_slug;
  if found then
    -- 抽獎會先鎖住活動，這裡取共用鎖：抽的當下不會有人登記到一半。
    -- 每個流程都先鎖活動、再鎖粉絲，順序一致才不會互相卡死。
    select a.content ->> 'kind', a.ends_at into v_kind, v_ends
    from public.activity_pages a where a.id = v_entry.page_id for share;
    -- 同一個信箱同時確認兩個連結時排隊處理，不會變成兩位粉絲。
    -- delete_person 也先取這把鎖，兩邊順序一致才不會互相卡死。
    perform pg_advisory_xact_lock(hashtextextended('person:' || v_entry.workspace_id || ':email:' || v_entry.email_key, 0));
    select * into v_entry from public.page_entries e where e.token_hash = p_token_hash for update;
  end if;
  if not found then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  if v_entry.confirmed_at is not null then
    return query select 'already'::text, v_entry.page_id;
    return;
  end if;
  if v_kind = 'draw' and v_ends <= clock_timestamp() then
    return query select 'closed'::text, v_entry.page_id;
    return;
  end if;
  if v_entry.created_at < now() - interval '24 hours' then
    return query select 'expired'::text, v_entry.page_id;
    return;
  end if;

  select cp.person_id into v_person
  from public.contact_points cp
  where cp.workspace_id = v_entry.workspace_id and cp.kind = 'email' and cp.value_key = v_entry.email_key;

  v_done := v_person is not null and exists (
    select 1 from public.page_entries e
    where e.page_id = v_entry.page_id and e.confirmed_at is not null and (e.email_key = v_entry.email_key or e.person_id = v_person)
  );

  if not v_done then
    if v_person is null then
      insert into public.people (workspace_id) values (v_entry.workspace_id) returning id into v_person;
      insert into public.contact_points (workspace_id, person_id, kind, value, value_key, verified_at)
      values (v_entry.workspace_id, v_person, 'email', v_entry.email, v_entry.email_key, now());
    else
      -- 退訂之後才送出的，等於重新同意聯絡；送出之後才退訂的，以退訂為準。
      update public.contact_points cp
      set value = v_entry.email,
          verified_at = now(),
          opted_out_at = case when cp.opted_out_at >= v_entry.created_at then cp.opted_out_at end
      where cp.workspace_id = v_entry.workspace_id and cp.kind = 'email' and cp.value_key = v_entry.email_key;
    end if;

    update public.people p
    set tags = (
          select coalesce(array_agg(t.tag order by t.pos), '{}')
          from (
            select u.tag, min(u.pos) as pos
            from unnest(p.tags || v_entry.tags) with ordinality as u (tag, pos)
            group by u.tag
          ) t
        ),
        source_page_id = case when p.first_reachable_at is null then v_entry.page_id else p.source_page_id end,
        first_reachable_at = coalesce(p.first_reachable_at, now())
    where p.id = v_person;

    update public.page_entries e set confirmed_at = now(), person_id = v_person where e.id = v_entry.id;
  end if;

  -- 用一次性連結進來、又驗證了這個信箱，才把留言的人接到這位粉絲。已經接到別人的不改。
  if v_entry.contact_id is not null then
    update public.contacts c set person_id = v_person
    where c.id = v_entry.contact_id and c.workspace_id = v_entry.workspace_id and c.person_id is null;
    if found then
      update public.people p
      set display_name = left(coalesce(nullif(c.display_name, ''), nullif(c.username, '')), 80)
      from public.contacts c
      where p.id = v_person and p.display_name is null and c.id = v_entry.contact_id;
    end if;
  end if;

  return query select case when v_done then 'already' else 'confirmed' end, v_entry.page_id;
end;
$$;

revoke execute on function public.guard_page_line() from public, anonymous, authenticated;
revoke execute on function public.merge_people(uuid, uuid) from public, anonymous, authenticated;
revoke execute on function public.confirm_line_entry(uuid, text, timestamptz) from public, anonymous, authenticated;
grant execute on function public.confirm_line_entry(uuid, text, timestamptz) to service_role;
