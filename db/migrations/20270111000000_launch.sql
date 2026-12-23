-- 正式公開前的檢查要從資料庫知道的事（src/lib/launch.ts）。只回傳有沒有做到，不含任何人的資料。
-- 回滾：drop function public.launch_facts();
create function public.launch_facts()
returns table (backup_at timestamptz, admins int, admins_two_step int)
language sql stable security definer set search_path = '' as
$$
  select (select h.at from ops.heartbeats h where h.name = 'backup'),
    (select count(*)::int from public.platform_admins),
    (select count(*)::int from public.platform_admins a join accounts.second_factors f on f.user_id = a.user_id and f.enabled_at is not null);
$$;
revoke execute on function public.launch_facts() from public, anonymous, authenticated;
grant execute on function public.launch_facts() to service_role;
