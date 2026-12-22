-- 活動列表的完成人數與粉絲搜尋。兩個函式都以呼叫者身分執行，受 RLS 限制。
--
-- 回滾：drop function public.page_entry_counts(uuid), public.search_people(uuid, text);

-- page_entries 不開放驗證代碼欄位，PostgREST 的內嵌計數（count(*)）會被擋，所以用函式計算。
create or replace function public.page_entry_counts(p_workspace uuid)
returns table (page_id uuid, total bigint)
language sql
stable
set search_path = ''
as $$
  select e.page_id, count(e.id)
  from public.page_entries e
  where e.workspace_id = p_workspace and e.confirmed_at is not null
  group by e.page_id;
$$;

-- 稱呼或 Email 包含關鍵字的粉絲；關鍵字空白時回傳全部。
create or replace function public.search_people(p_workspace uuid, p_query text)
returns setof public.people
language sql
stable
set search_path = ''
as $$
  select p.*
  from public.people p
  where p.workspace_id = p_workspace
    and (
      p_query = ''
      or position(lower(p_query) in lower(p.display_name)) > 0
      or exists (
        select 1 from public.contact_points cp
        where cp.person_id = p.id and cp.kind = 'email' and position(lower(p_query) in lower(cp.value)) > 0
      )
    );
$$;

revoke execute on function public.page_entry_counts(uuid) from public, anonymous;
grant execute on function public.page_entry_counts(uuid) to authenticated, service_role;
revoke execute on function public.search_people(uuid, text) from public, anonymous;
grant execute on function public.search_people(uuid, text) to authenticated, service_role;
