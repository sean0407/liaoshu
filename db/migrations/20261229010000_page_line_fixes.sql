-- 活動頁用 LINE 領取：審查後的修正。

alter table public.page_entries
  -- 代碼用過的時間。不能只看 line_contact_id：聯絡人刪除後它會變成空的，舊代碼就又能用了。
  add column line_code_used_at timestamptz,
  -- 用 Email 送出時的瀏覽器代號（雜湊）。只有同一個瀏覽器點驗證信，才給他加 LINE 的代碼。
  add column browser_hash text,
  -- 用 Email 確認完、選擇再加 LINE 時看到的同意內容
  add column line_consent_text text;
update public.page_entries set line_code_used_at = coalesce(confirmed_at, now()) where line_contact_id is not null;

-- 退出和恢復都用事件發生的時間比較。
create or replace function public.line_fan(p_contact uuid, p_friend boolean, p_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact public.contacts;
  v_person uuid;
  v_blocked boolean;
  v_back boolean;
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
  v_back := p_friend is null and v_contact.is_follower is false and coalesce(v_contact.friend_changed_at < p_at, true);
  if v_back then
    -- 還不知道有沒有加好友，只確定沒有封鎖
    update public.contacts c set is_follower = null, friend_changed_at = p_at where c.id = p_contact;
    v_contact.is_follower := null;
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
          v_contact.channel_id || ':' || v_contact.external_user_id, now(), case when v_blocked then p_at end)
  on conflict (workspace_id, kind, value_key) do update
    set opted_out_at = case
      -- 只有比退出更晚的加好友或傳訊才算恢復；晚到的舊事件不能蓋掉退出
      when (p_friend or v_back) and contact_points.opted_out_at <= p_at then null
      when p_friend is false then coalesce(contact_points.opted_out_at, p_at)
      else contact_points.opted_out_at
    end;
  update public.people p
  set first_reachable_at = case when v_blocked then p.first_reachable_at else coalesce(p.first_reachable_at, now()) end,
      display_name = coalesce(p.display_name, left(nullif(v_contact.display_name, ''), 80))
  where p.id = v_person;
end;
$$;

-- 合併時先鎖住兩邊參加過的活動。
create or replace function public.merge_people(p_from uuid, p_into uuid)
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
  -- 和開獎用同一把鎖（活動），開獎途中不會少一個人或多一個人。
  perform 1 from public.activity_pages a
  where a.id in (select e.page_id from public.page_entries e where e.person_id in (p_from, p_into))
  order by a.id for share;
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
      source_page_id = case when v_into.first_reachable_at is null or v_from.first_reachable_at < v_into.first_reachable_at then v_from.source_page_id else v_into.source_page_id end,
      source = case when v_into.first_reachable_at is null or v_from.first_reachable_at < v_into.first_reachable_at then v_from.source else v_into.source end,
      first_reachable_at = least(v_into.first_reachable_at, v_from.first_reachable_at)
  where p.id = p_into;
  delete from public.people p where p.id = p_from;
  return true;
end;
$$;

-- 代碼用過就記時間；截止的抽獎在改任何資料之前就擋下。
create or replace function public.confirm_line_entry(p_contact uuid, p_code_hash text, p_at timestamptz)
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
  if v_entry.line_code_used_at is not null then
    return query select case when v_entry.line_contact_id is not distinct from p_contact then 'already' else 'used' end, v_entry.id;
    return;
  end if;
  if p_at > v_entry.line_code_at + interval '30 minutes' then
    return query select 'expired'::text, v_entry.id;
    return;
  end if;

  if v_entry.confirmed_at is null and v_kind = 'draw' and v_ends <= clock_timestamp() then
    return query select 'closed'::text, v_entry.id;
    return;
  end if;

  -- 用完就作廢；重新同意接收 LINE 消息（之後才退出的不算）。
  update public.page_entries e set line_contact_id = p_contact, line_code_used_at = now() where e.id = v_entry.id;
  update public.contact_points cp
  set opted_out_at = null
  where cp.contact_id = p_contact and cp.opted_out_at < v_entry.line_code_at and v_contact.is_follower is distinct from false;

  if v_entry.confirmed_at is not null then
    -- 已經用 Email 確認過的人，在領取頁拿到這個代碼：兩邊是同一個人。
    v_merged := public.merge_people(v_contact.person_id, v_entry.person_id);
    return query select case when v_merged then 'linked' else 'separate' end, v_entry.id;
    return;
  end if;

  if exists (
    select 1 from public.page_entries e
    where e.page_id = v_entry.page_id and e.person_id = v_contact.person_id and e.confirmed_at is not null
  ) then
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
  set confirmed_at = now(), person_id = v_contact.person_id
  where e.id = v_entry.id;

  -- 從留言後的私訊過來的：把留言的帳號也接到同一位。已經接到別人的不改。
  if v_entry.contact_id is not null then
    update public.contacts c set person_id = v_contact.person_id
    where c.id = v_entry.contact_id and c.workspace_id = v_entry.workspace_id and c.person_id is null;
  end if;
  return query select 'confirmed'::text, v_entry.id;
end;
$$;
