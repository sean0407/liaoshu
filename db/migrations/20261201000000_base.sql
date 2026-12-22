-- 角色與預設權限。
--   anonymous：沒登入（名稱和 Neon 的 Data API 一樣）；authenticated：登入的使用者，受 RLS 限制；service_role：伺服器，不受 RLS 限制。
-- 請求帶的 JWT 由 role 欄位決定用哪個角色、sub 欄位代表使用者。
--
-- Neon 上要先啟用 Data API（會建立 authenticator 與 auth.uid），再執行 migration；
-- 啟用時「Grant public schema access」要關掉，權限全部由 migration 決定。

do $$
declare
  r record;
begin
  for r in select * from (values ('anonymous', ''), ('authenticated', ''), ('service_role', 'bypassrls')) as t (name, options) loop
    if not exists (select 1 from pg_catalog.pg_roles where rolname = r.name) then
      execute format('create role %I nologin noinherit %s', r.name, r.options);
    end if;
  end loop;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'authenticator') then
    grant anonymous, authenticated, service_role to authenticator;
  end if;
end;
$$;

create schema if not exists auth;
do $$
begin
  if to_regprocedure('auth.uid()') is null then
    create function auth.uid() returns uuid language sql stable set search_path = '' as
      $f$ select nullif(nullif(current_setting('request.jwt.claims', true), '')::json ->> 'sub', '')::uuid $f$;
  end if;
end;
$$;

-- Neon 建立角色時可能已經給過權限，先全部收回，之後只剩這裡和各個 migration 給的。
revoke all on schema public from public, anonymous, authenticated;
revoke all on all tables in schema public from public, anonymous, authenticated;
revoke all on all functions in schema public from public, anonymous, authenticated;
alter default privileges in schema public revoke all on tables from anonymous, authenticated;
alter default privileges in schema public revoke all on sequences from anonymous, authenticated;
alter default privileges in schema public revoke all on functions from anonymous, authenticated;

-- 新表格先開放讀寫給登入者（受 RLS 限制），再由各個 migration 收回不該有的。
-- 不給 truncate、references、trigger：這幾項不受 RLS 限制。
-- 新函式預設只有伺服器能呼叫，要給登入者的再個別開放。沒登入的人什麼都不給：公開活動頁由伺服器讀取。
grant usage on schema public to authenticated, service_role;
alter default privileges revoke execute on functions from public;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;
