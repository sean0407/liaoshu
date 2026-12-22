-- 審查後的修正：
--   1. 送出之後才退訂的，不會被較早的驗證信蓋掉。
--   2. 驗證連結只能在它自己的活動網址上使用。
--   3. 粉絲標籤不再截斷，新活動的標籤一定貼得上。
--   4. 確認與刪除粉絲用同樣的順序上鎖，同時發生時不會互相卡死。
--   5. 寄信失敗時把次數還回去。
--
-- 回滾：
--   drop function public.release_rate_limit(text), public.confirm_page_entry(text, text);
--   再重新執行 20261222000000_fans_and_pages.sql 裡的 confirm_page_entry、delete_person 與對應的權限。

drop function public.confirm_page_entry(text);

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
begin
  -- 網址上的活動要和這封信的活動相同，粉絲看到的主辦人才會是實際收到資料的人。
  select e.* into v_entry
  from public.page_entries e join public.activity_pages a on a.id = e.page_id
  where e.token_hash = p_token_hash and a.slug = p_slug;
  if found then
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

-- 刪除一位粉絲：聯絡方式、活動答案，以及同一個信箱還沒驗證的送出紀錄都一起刪除。
create or replace function public.delete_person(p_workspace uuid, p_person uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('person:' || p_workspace || ':email:' || cp.value_key, 0))
  from (
    select c.value_key from public.contact_points c
    where c.workspace_id = p_workspace and c.person_id = p_person and c.kind = 'email'
    order by c.value_key
  ) cp;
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

-- 寄信沒成功時把剛才記的一次還回去。
create or replace function public.release_rate_limit(p_key text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.rate_limits r set count = greatest(r.count - 1, 0) where r.key = p_key;
$$;

revoke execute on function public.confirm_page_entry(text, text) from public, anonymous, authenticated;
grant execute on function public.confirm_page_entry(text, text) to service_role;
revoke execute on function public.release_rate_limit(text) from public, anonymous, authenticated;
grant execute on function public.release_rate_limit(text) to service_role;
