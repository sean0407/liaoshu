-- 平台自己的狀態：每日備份最近一次成功的時間，以及目前還沒恢復的警報（同一件事只通知一次，恢復時再通知一次）。
-- 用法見 src/lib/ops.ts。ops 這個 schema 由 scripts/migrate.mjs 建立，不對外。
--
-- 回滾：drop function public.last_backup(), public.ops_alerts(), public.set_ops_alert(text, boolean); drop table ops.heartbeats, ops.alerts;

create table ops.heartbeats (name text primary key, at timestamptz not null);
create table ops.alerts (name text primary key, since timestamptz not null default now());

-- 從來沒有成功過時，回傳資料庫建立的時間：備份一直沒設定好，隔天也會通知。
create function public.last_backup()
returns timestamptz
language sql stable security definer set search_path = '' as
$$ select coalesce((select h.at from ops.heartbeats h where h.name = 'backup'), (select min(m.applied_at) from ops.migrations m)) $$;

-- 已經通知過、還沒恢復的警報
create function public.ops_alerts()
returns text[]
language sql stable security definer set search_path = '' as
$$ select coalesce(array_agg(a.name), '{}') from ops.alerts a $$;

create function public.set_ops_alert(p_name text, p_failing boolean)
returns void
language plpgsql security definer set search_path = '' as
$$
begin
  if p_failing then
    insert into ops.alerts (name) values (p_name) on conflict (name) do nothing;
  else
    delete from ops.alerts a where a.name = p_name;
  end if;
end;
$$;

revoke execute on function public.last_backup(), public.ops_alerts(), public.set_ops_alert(text, boolean) from public, anonymous, authenticated;
grant execute on function public.last_backup(), public.ops_alerts(), public.set_ops_alert(text, boolean) to service_role;
