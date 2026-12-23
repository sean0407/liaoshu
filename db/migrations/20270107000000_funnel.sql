-- 平台管理的「從註冊到第一位粉絲」：註冊時記下從哪一類來源來的。
-- 來源只有分類（例如 search、instagram），不含網址、IP 或裝置，見 src/lib/source.ts。
--
-- 舊版程式呼叫 account_sign_up 時沒有 p_source，照樣可以用。
--
-- 回滾：drop function public.platform_funnel(date), public.account_sign_up(text, text, text, text, text);
--   把 20261202000000_accounts.sql 的 account_sign_up 建回來（含最後的權限設定）；
--   drop table accounts.signups; alter table accounts.users drop column source;

alter table accounts.users add column source text not null default 'unknown' check (source ~ '^[a-z]{2,20}$');

-- 每天每個來源有幾個人註冊。沒完成驗證的帳號 7 天後會刪掉，所以註冊數要另外記，不能事後再數。
create table accounts.signups (
  day date not null,
  source text not null,
  count int not null,
  primary key (day, source)
);
insert into accounts.signups (day, source, count)
select (u.created_at at time zone 'Asia/Taipei')::date, 'unknown', count(*) from accounts.users u group by 1;

drop function public.account_sign_up(text, text, text, text);
create function public.account_sign_up(p_email text, p_password text, p_browser text, p_token text, p_source text default 'unknown')
returns text
language plpgsql security definer set search_path = '' as
$$
declare
  v_hash text := accounts.hash_password(p_password); -- 不論帳號在不在都算一次，花的時間才一樣
  v_user accounts.users;
  v_new boolean;
begin
  insert into accounts.users (email, source) values (p_email, p_source) on conflict (email) do nothing;
  v_new := found;
  select * into strict v_user from accounts.users u where u.email = p_email for update;
  if v_user.verified_at is not null then
    return 'exists';
  end if;
  insert into accounts.links (token_hash, user_id, kind, password_hash, browser_hash, expires_at)
  values (p_token, v_user.id, 'email', v_hash, p_browser, now() + interval '24 hours');
  if v_new then
    insert into accounts.signups as s (day, source, count) values ((now() at time zone 'Asia/Taipei')::date, p_source, 1)
    on conflict (day, source) do update set count = s.count + 1;
  end if;
  return 'sent';
end;
$$;

-- p_since（台北日期）以後註冊的人，每個來源各走到哪一步。後面四步只算還在的帳號。
create function public.platform_funnel(p_since date)
returns table (source text, signups int, verified int, activity int, live int, fan int)
language sql
stable
security definer
rows 12
set search_path = ''
set jit = off
as $$
  with joined as (
    select s.source, sum(s.count)::int as signups from accounts.signups s where s.day >= p_since group by s.source
  ), reached as (
    select u.source, count(*)::int as verified,
      count(*) filter (where exists (select 1 from public.activity_pages a where a.workspace_id = m.workspace_id))::int as activity,
      count(*) filter (where exists (select 1 from public.activity_pages a where a.workspace_id = m.workspace_id and a.status <> 'draft'))::int as live,
      count(*) filter (where exists (select 1 from public.people p where p.workspace_id = m.workspace_id))::int as fan
    from accounts.users u
    left join public.workspace_members m on m.user_id = u.id and m.role = 'owner'
    where u.verified_at is not null and u.created_at >= p_since::timestamp at time zone 'Asia/Taipei'
    group by u.source
  )
  select coalesce(j.source, r.source), coalesce(j.signups, 0), coalesce(r.verified, 0), coalesce(r.activity, 0), coalesce(r.live, 0), coalesce(r.fan, 0)
  from joined j full join reached r on r.source = j.source;
$$;

revoke execute on function public.account_sign_up(text, text, text, text, text), public.platform_funnel(date) from public, anonymous, authenticated;
grant execute on function public.account_sign_up(text, text, text, text, text), public.platform_funnel(date) to service_role;
