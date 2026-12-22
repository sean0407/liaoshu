-- 三種玩法：測驗、抽獎、限時領取。玩法本身存在 activity_pages.content，這裡處理抽獎需要的規則與紀錄。
--   1. 上線過的活動不能換玩法；抽過獎的活動不能改截止時間，也不能重新上線。
--   2. 抽獎只算截止前確認的人，截止後才點驗證信的不登記。
--   3. 每次抽獎留下紀錄；同一個活動不會重複抽到同一位粉絲。
--
-- 回滾：
--   drop trigger activity_pages_guard on public.activity_pages; drop function public.guard_activity_page();
--   drop function public.draw_pool(uuid, uuid), public.draw_winners(uuid, uuid, uuid, uuid, text, int);
--   drop table public.page_draw_winners, public.page_draws;
--   再重新執行 20261222020000_review_fixes.sql 裡的 confirm_page_entry。

create table public.page_draws (
  -- 由畫面產生，連按兩下或斷線重送時是同一筆，不會多抽一次
  id uuid primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  page_id uuid not null,
  -- first：第一次抽出名額；extra：之後補抽
  kind text not null check (kind in ('first', 'extra')),
  requested int not null check (requested between 1 and 100),
  -- 抽的當下有資格的人數（不含之前已經抽中的人）
  pool int not null,
  -- 當時的獎品與規則，之後改活動內容也不影響
  prize text not null,
  rules text not null,
  drawn_by uuid references accounts.users (id) on delete set null,
  drawn_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, page_id) references public.activity_pages (workspace_id, id) on delete cascade
);
create index page_draws_page_idx on public.page_draws (page_id, drawn_at);
create unique index page_draws_first_idx on public.page_draws (page_id) where kind = 'first';

create table public.page_draw_winners (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  draw_id uuid not null,
  page_id uuid not null,
  -- 粉絲要求刪除資料後變成空值，只留下「抽出過一位」的紀錄
  person_id uuid,
  position int not null,
  unique (page_id, person_id),
  foreign key (workspace_id, draw_id) references public.page_draws (workspace_id, id) on delete cascade,
  foreign key (workspace_id, page_id) references public.activity_pages (workspace_id, id) on delete cascade,
  foreign key (workspace_id, person_id) references public.people (workspace_id, id) on delete set null (person_id)
);
create index page_draw_winners_draw_idx on public.page_draw_winners (draw_id, position);
create index page_draw_winners_person_idx on public.page_draw_winners (person_id);

-- 活動頁的內容開放成員直接更新，所以這些限制放在資料庫。
create or replace function public.guard_activity_page()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status <> 'draft' and new.content ->> 'kind' is distinct from old.content ->> 'kind' then
    raise exception 'kind_locked';
  end if;
  if (new.ends_at is distinct from old.ends_at or (new.status = 'live' and old.status <> 'live'))
     and exists (select 1 from public.page_draws d where d.page_id = old.id) then
    raise exception 'already_drawn';
  end if;
  return new;
end;
$$;
create trigger activity_pages_guard before update on public.activity_pages
  for each row execute function public.guard_activity_page();

-- 抽獎。result：drawn（完成，或同一個 p_draw 之前已經完成）、not_found、not_ended、already（第一次已經抽過）、
-- not_yet（還沒抽第一次就要補抽）、empty（沒有人可以抽）。
create or replace function public.draw_winners(p_workspace uuid, p_page uuid, p_draw uuid, p_user uuid, p_kind text, p_count int)
returns table (result text, winners int)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_page public.activity_pages;
  v_pool int;
  v_won int;
  v_tag text;
begin
  -- 鎖住活動：兩個人同時按抽獎、或還有人正在確認參加時排隊處理。
  select * into v_page from public.activity_pages a where a.id = p_page and a.workspace_id = p_workspace for update;
  if not found or v_page.status = 'draft' or v_page.content ->> 'kind' is distinct from 'draw' then
    return query select 'not_found'::text, 0;
    return;
  end if;
  if exists (select 1 from public.page_draws d where d.id = p_draw and d.page_id = p_page) then
    return query select 'drawn'::text, (select count(*)::int from public.page_draw_winners w where w.draw_id = p_draw);
    return;
  end if;
  if v_page.ends_at is null or v_page.ends_at > clock_timestamp() then
    return query select 'not_ended'::text, 0;
    return;
  end if;
  if p_kind = 'first' and exists (select 1 from public.page_draws d where d.page_id = p_page) then
    return query select 'already'::text, 0;
    return;
  end if;
  if p_kind = 'extra' and not exists (select 1 from public.page_draws d where d.page_id = p_page) then
    return query select 'not_yet'::text, 0;
    return;
  end if;

  select count(distinct e.person_id) into v_pool
  from public.page_entries e
  where e.page_id = p_page and e.confirmed_at is not null
    and not exists (select 1 from public.page_draw_winners w where w.page_id = p_page and w.person_id = e.person_id);
  if v_pool = 0 then
    return query select 'empty'::text, 0;
    return;
  end if;

  insert into public.page_draws (id, workspace_id, page_id, kind, requested, pool, prize, rules, drawn_by)
  values (p_draw, p_workspace, p_page, p_kind, p_count, v_pool,
          coalesce(v_page.content ->> 'giftName', ''), coalesce(v_page.content ->> 'rules', ''), p_user);

  -- gen_random_uuid 用系統的安全亂數，每個人機會相同；同一人用幾個信箱參加都只有一次機會。
  insert into public.page_draw_winners (workspace_id, draw_id, page_id, person_id, position)
  select p_workspace, p_draw, p_page, r.person_id, row_number() over (order by r.lot)
  from (
    select c.person_id, gen_random_uuid() as lot
    from (
      select distinct e.person_id
      from public.page_entries e
      where e.page_id = p_page and e.confirmed_at is not null
        and not exists (select 1 from public.page_draw_winners w where w.page_id = p_page and w.person_id = e.person_id)
    ) c
    order by lot
    limit p_count
  ) r;
  get diagnostics v_won = row_count;

  -- 貼上標籤，之後可以只聯絡得獎的人。
  v_tag := left('得獎：' || v_page.title, 30);
  update public.people p set tags = p.tags || v_tag
  from public.page_draw_winners w
  where w.draw_id = p_draw and p.id = w.person_id and not (v_tag = any (p.tags));

  return query select 'drawn'::text, v_won;
end;
$$;

-- 同 20261222020000，多了抽獎截止後不再登記（result = closed）。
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

  if v_person is not null and exists (
    select 1 from public.page_entries e
    where e.page_id = v_entry.page_id and e.email_key = v_entry.email_key and e.confirmed_at is not null
  ) then
    return query select 'already'::text, v_entry.page_id;
    return;
  end if;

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
  return query select 'confirmed'::text, v_entry.page_id;
end;
$$;

alter table public.page_draws enable row level security;
alter table public.page_draw_winners enable row level security;
revoke all on public.page_draws, public.page_draw_winners from anonymous, authenticated;
-- 紀錄只能看，不能改也不能刪（刪除整個活動時才會一起刪）。
grant select on public.page_draws, public.page_draw_winners to authenticated;
create policy page_draws_select on public.page_draws
  for select to authenticated using (public.is_member(workspace_id));
create policy page_draw_winners_select on public.page_draw_winners
  for select to authenticated using (public.is_member(workspace_id));

revoke execute on function public.guard_activity_page() from public, anonymous, authenticated;
revoke execute on function public.draw_winners(uuid, uuid, uuid, uuid, text, int) from public, anonymous, authenticated;
grant execute on function public.draw_winners(uuid, uuid, uuid, uuid, text, int) to service_role;

-- 還沒抽中過的登記人數。以呼叫者身分執行，受 RLS 限制。
create or replace function public.draw_pool(p_workspace uuid, p_page uuid)
returns int
language sql
stable
set search_path = ''
as $$
  select count(distinct e.person_id)::int
  from public.page_entries e
  where e.workspace_id = p_workspace and e.page_id = p_page and e.confirmed_at is not null
    and not exists (select 1 from public.page_draw_winners w where w.page_id = p_page and w.person_id = e.person_id);
$$;
revoke execute on function public.draw_pool(uuid, uuid) from public, anonymous;
grant execute on function public.draw_pool(uuid, uuid) to authenticated, service_role;
