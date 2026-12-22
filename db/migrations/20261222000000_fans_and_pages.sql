-- 互動活動頁與粉絲名單。
-- contacts 是「每個社群帳號一筆」；people 是「一個真人一筆」，之後 LINE、Instagram 的紀錄都掛到同一個人底下。
-- 只有驗證過的聯絡方式才會建立粉絲：活動頁送出時先存成 page_entries（待驗證），點了驗證信才進名單。
--
-- 回滾：
--   drop function public.fan_summary(uuid, timestamptz), public.delete_person(uuid, uuid),
--     public.confirm_page_entry(text), public.hit_rate_limit(text, int, int);
--   drop table public.rate_limits, public.page_entries, public.contact_points, public.people, public.activity_pages;

-- ───────────────────────── 活動頁 ─────────────────────────

create table public.activity_pages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  -- 公開網址 /p/<slug>，由伺服器產生
  slug text not null unique check (slug ~ '^[a-z0-9]{6,40}$'),
  title text not null check (char_length(title) between 1 and 60),
  status text not null default 'draft' check (status in ('draft', 'live', 'paused')),
  locale text not null default 'zh-TW' check (locale in ('zh-TW', 'en')),
  -- 頁面內容，格式見 src/lib/pages/types.ts
  content jsonb not null,
  -- 完成活動的粉絲都會貼上的標籤
  tags text[] not null default '{}' check (cardinality(tags) <= 10),
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  check (pg_column_size(content) < 50000)
);
create index activity_pages_workspace_idx on public.activity_pages (workspace_id, created_at desc);
create trigger activity_pages_touch before update on public.activity_pages
  for each row execute function public.touch_updated_at();

-- ───────────────────────── 粉絲 ─────────────────────────

create table public.people (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  display_name text check (char_length(display_name) <= 80),
  tags text[] not null default '{}',
  -- 第一次可以再聯絡的時間，以及是哪個活動帶來的
  first_reachable_at timestamptz,
  source_page_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, source_page_id) references public.activity_pages (workspace_id, id)
    on delete set null (source_page_id)
);
create index people_workspace_idx on public.people (workspace_id, first_reachable_at desc);
create index people_source_idx on public.people (source_page_id);
create trigger people_touch before update on public.people
  for each row execute function public.touch_updated_at();

-- 聯絡方式：已驗證而且沒有退出，才算「可以再聯絡」。
create table public.contact_points (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  person_id uuid not null,
  kind text not null check (kind in ('email', 'line')),
  -- 實際聯絡用的值（Email 地址或 LINE 使用者 ID）
  value text not null check (char_length(value) between 1 and 254),
  -- 判斷是不是同一個信箱用的值，例如 Gmail 忽略句點與 + 後面的字
  value_key text not null,
  verified_at timestamptz,
  -- 退訂、封鎖或要求不要再聯絡的時間
  opted_out_at timestamptz,
  created_at timestamptz not null default now(),
  unique (workspace_id, kind, value_key),
  foreign key (workspace_id, person_id) references public.people (workspace_id, id) on delete cascade
);
create index contact_points_person_idx on public.contact_points (person_id);

-- 活動頁的每一次送出。
create table public.page_entries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  page_id uuid not null,
  person_id uuid,
  email text not null,
  email_key text not null,
  -- [{ question, answer }]，存當下的文字，之後改活動內容也不影響
  answers jsonb not null default '[]'::jsonb,
  tags text[] not null default '{}',
  -- 送出當下畫面上的同意內容
  consent_text text not null,
  -- 驗證信連結的 SHA-256，不存原始代碼
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  foreign key (workspace_id, page_id) references public.activity_pages (workspace_id, id) on delete cascade,
  foreign key (workspace_id, person_id) references public.people (workspace_id, id) on delete cascade,
  check ((confirmed_at is null) = (person_id is null))
);
-- 同一個信箱在同一個活動只能完成一次。
create unique index page_entries_once_idx on public.page_entries (page_id, email_key) where confirmed_at is not null;
create index page_entries_person_idx on public.page_entries (person_id);
create index page_entries_pending_idx on public.page_entries (created_at) where confirmed_at is null;

-- 公開頁的次數限制。key 只存雜湊，不存 IP 或 Email 原文。
create table public.rate_limits (
  key text primary key,
  window_start timestamptz not null,
  count int not null
);
create index rate_limits_window_idx on public.rate_limits (window_start);

-- ───────────────────────── 函式 ─────────────────────────

-- 記一次並回報是否還在上限內。
create or replace function public.hit_rate_limit(p_key text, p_window_seconds int, p_max int)
returns boolean
language sql
security definer
set search_path = ''
as $$
  insert into public.rate_limits as r (key, window_start, count)
  values (p_key, now(), 1)
  on conflict (key) do update
  set count = case when r.window_start <= now() - make_interval(secs => p_window_seconds) then 1 else r.count + 1 end,
      window_start = case when r.window_start <= now() - make_interval(secs => p_window_seconds) then now() else r.window_start end
  returning count <= p_max;
$$;

-- 點驗證信連結：找到或建立粉絲、貼標籤、記錄來源，一次完成。
-- result：confirmed（這次完成）、already（之前完成過）、expired、not_found。
create or replace function public.confirm_page_entry(p_token_hash text)
returns table (result text, page_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_entry public.page_entries;
  v_person uuid;
begin
  select * into v_entry from public.page_entries e where e.token_hash = p_token_hash for update;
  if not found then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  if v_entry.confirmed_at is not null then
    return query select 'already'::text, v_entry.page_id;
    return;
  end if;
  if v_entry.created_at < now() - interval '24 hours' then
    return query select 'expired'::text, v_entry.page_id;
    return;
  end if;

  -- 同一個信箱同時確認兩個連結時排隊處理，不會變成兩位粉絲。
  perform pg_advisory_xact_lock(hashtextextended('person:' || v_entry.workspace_id || ':email:' || v_entry.email_key, 0));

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
    -- 這次重新看過同意內容並驗證，等於重新同意聯絡。
    update public.contact_points cp
    set value = v_entry.email, verified_at = now(), opted_out_at = null
    where cp.workspace_id = v_entry.workspace_id and cp.kind = 'email' and cp.value_key = v_entry.email_key;
  end if;

  update public.people p
  set tags = (
        select coalesce(array_agg(t.tag order by t.pos), '{}')
        from (
          select u.tag, min(u.pos) as pos
          from unnest(p.tags || v_entry.tags) with ordinality as u (tag, pos)
          group by u.tag
          order by min(u.pos)
          limit 50
        ) t
      ),
      source_page_id = case when p.first_reachable_at is null then v_entry.page_id else p.source_page_id end,
      first_reachable_at = coalesce(p.first_reachable_at, now())
  where p.id = v_person;

  update public.page_entries e set confirmed_at = now(), person_id = v_person where e.id = v_entry.id;
  return query select 'confirmed'::text, v_entry.page_id;
end;
$$;

-- 刪除一位粉絲：聯絡方式、活動答案，以及同一個信箱還沒驗證的送出紀錄都一起刪除。
create or replace function public.delete_person(p_workspace uuid, p_person uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.people p where p.id = p_person and p.workspace_id = p_workspace for update;
  if not found then
    return false;
  end if;
  delete from public.page_entries e
  using public.contact_points cp
  where cp.person_id = p_person and cp.kind = 'email'
    and e.workspace_id = p_workspace and e.email_key = cp.value_key;
  delete from public.people p where p.id = p_person;
  return true;
end;
$$;

-- 首頁數字：目前可以再聯絡的粉絲總數、從 p_since 起新增幾位、各由哪個活動帶來。
-- 以呼叫者身分執行，受 RLS 限制。
create or replace function public.fan_summary(p_workspace uuid, p_since timestamptz)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with reachable as (
    select p.id, p.first_reachable_at, p.source_page_id
    from public.people p
    where p.workspace_id = p_workspace
      and exists (
        select 1 from public.contact_points cp
        where cp.person_id = p.id and cp.verified_at is not null and cp.opted_out_at is null
      )
  ),
  fresh as (select * from reachable r where r.first_reachable_at >= p_since),
  sources as (
    select f.source_page_id, a.title, count(*) as n
    from fresh f left join public.activity_pages a on a.id = f.source_page_id
    group by f.source_page_id, a.title
  )
  select jsonb_build_object(
    'total', (select count(*) from reachable),
    'fresh', (select count(*) from fresh),
    'sources', coalesce(
      (select jsonb_agg(jsonb_build_object('pageId', s.source_page_id, 'title', s.title, 'count', s.n) order by s.n desc, s.title)
       from sources s),
      '[]'::jsonb)
  );
$$;

-- ───────────────────────── 權限 ─────────────────────────

alter table public.activity_pages enable row level security;
alter table public.people enable row level security;
alter table public.contact_points enable row level security;
alter table public.page_entries enable row level security;
alter table public.rate_limits enable row level security;

revoke all on public.activity_pages, public.people, public.contact_points, public.page_entries, public.rate_limits
  from anonymous, authenticated;

-- 活動頁：成員可讀寫內容；網址代碼與狀態由伺服器決定。
grant select, delete on public.activity_pages to authenticated;
grant update (title, locale, content, tags, ends_at) on public.activity_pages to authenticated;
create policy activity_pages_all on public.activity_pages
  for all to authenticated
  using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));

-- 粉絲：成員可讀，可改稱呼與標籤；其他異動只由伺服器處理。
grant select on public.people to authenticated;
grant update (display_name, tags) on public.people to authenticated;
create policy people_select on public.people
  for select to authenticated using (public.is_member(workspace_id));
create policy people_update on public.people
  for update to authenticated
  using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));

grant select on public.contact_points to authenticated;
create policy contact_points_select on public.contact_points
  for select to authenticated using (public.is_member(workspace_id));

-- 送出紀錄：不開放驗證代碼；只看得到已經驗證的，沒驗證的信箱可能是別人亂填的。
grant select (id, workspace_id, page_id, person_id, answers, tags, consent_text, created_at, confirmed_at)
  on public.page_entries to authenticated;
create policy page_entries_select on public.page_entries
  for select to authenticated using (public.is_member(workspace_id) and confirmed_at is not null);

revoke execute on function public.hit_rate_limit(text, int, int) from public, anonymous, authenticated;
grant execute on function public.hit_rate_limit(text, int, int) to service_role;
revoke execute on function public.confirm_page_entry(text) from public, anonymous, authenticated;
grant execute on function public.confirm_page_entry(text) to service_role;
revoke execute on function public.delete_person(uuid, uuid) from public, anonymous, authenticated;
grant execute on function public.delete_person(uuid, uuid) to service_role;
revoke execute on function public.fan_summary(uuid, timestamptz) from public, anonymous;
grant execute on function public.fan_summary(uuid, timestamptz) to authenticated, service_role;
