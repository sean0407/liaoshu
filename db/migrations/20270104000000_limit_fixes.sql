-- 同時上線的活動數改由資料庫把關：兩個分頁同時按上線、直接改截止時間都不能超過。額度通知不會卡在同幾個寄不出去的客戶。
--
-- 回滾：drop trigger activity_pages_live_limit on public.activity_pages; drop function public.guard_live_pages(), public.live_page_limit(text);
--   claim_limit_notices 用 20270102000000_limits_and_reports.sql 的版本重建。

-- 各方案同時上線的上限，null 是不限。要和 src/lib/plans.ts 相同，由測試核對。
create function public.live_page_limit(p_plan text)
returns int
language sql
immutable
set search_path = ''
as $$
  select case p_plan when 'starter' then 10 when 'pro' then null when 'business' then null else 3 end;
$$;

create function public.guard_live_pages()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit int;
begin
  if new.status <> 'live' or new.ends_at <= now() or (old.status = 'live' and (old.ends_at is null or old.ends_at > now())) then
    return new;
  end if;
  select public.live_page_limit(w.plan) into v_limit from public.workspaces w where w.id = new.workspace_id;
  if v_limit is null then
    return new;
  end if;
  -- 同一個工作區排隊檢查，後面的才看得到前面剛上線的
  perform pg_advisory_xact_lock(hashtextextended('live_pages:' || new.workspace_id, 0));
  if (select count(*) from public.activity_pages a
      where a.workspace_id = new.workspace_id and a.id <> new.id and a.status = 'live' and (a.ends_at is null or a.ends_at > now())) >= v_limit then
    raise exception 'live_pages_full';
  end if;
  return new;
end;
$$;
create trigger activity_pages_live_limit before update of status, ends_at on public.activity_pages
  for each row execute function public.guard_live_pages();

revoke execute on function public.live_page_limit(text), public.guard_live_pages() from public, anonymous, authenticated;
grant execute on function public.live_page_limit(text) to service_role;

-- 只改挑選順序：每次隨機挑，寄不出去的客戶不會一直佔住名額
create or replace function public.claim_limit_notices(p_month date, p_limits jsonb)
returns table (workspace_id uuid, kind text, owners text[])
language sql
security definer
set search_path = ''
as $$
  with used as (
    select u.workspace_id, u.kind, u.count from public.usage_counters u where u.month = p_month and u.kind in ('entry', 'trigger_live', 'ai_live')
    union all
    select p.workspace_id, 'fans', count(*)::int from public.people p where p.source is null group by p.workspace_id
  ), fresh as (
    insert into public.limit_notices (workspace_id, month, kind)
    select w.id, p_month, used.kind
    from used join public.workspaces w on w.id = used.workspace_id
    where w.suspended_at is null and used.count >= (p_limits -> w.plan ->> used.kind)::int
      and not exists (select 1 from public.limit_notices n where n.workspace_id = w.id and n.month = p_month and n.kind = used.kind)
    order by random()
    limit 3
    on conflict do nothing
    returning limit_notices.workspace_id, limit_notices.kind
  )
  select f.workspace_id, f.kind, array(select e from public.workspace_owner_emails(f.workspace_id) e) from fresh f;
$$;
