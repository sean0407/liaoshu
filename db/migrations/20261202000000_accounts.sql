-- 帳號與登入。表格放在 accounts 這個不對外的 schema，只能透過下面的函式存取，而且只有伺服器能呼叫。
--
--   - 密碼在資料庫裡用 bcrypt 加密。
--   - 登入憑證與信件連結都是 256 位元亂數，資料庫只存 SHA-256，資料外洩也不能拿來登入。
--   - 註冊時填的密碼先跟著驗證信的連結走，點了連結才生效；而且要在註冊的同一個瀏覽器完成。
--     在別的瀏覽器完成驗證的人要重新設定密碼，這樣別人拿你的信箱先註冊，也不會留下他知道的密碼。

create schema accounts;
revoke all on schema accounts from public;
create extension if not exists pgcrypto with schema accounts;

create table accounts.users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email) and char_length(email) <= 254),
  password_hash text,
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

create table accounts.links (
  token_hash text primary key,
  user_id uuid not null references accounts.users (id) on delete cascade,
  kind text not null check (kind in ('email', 'recovery')),
  -- 註冊時的密碼，以及註冊的是哪一個瀏覽器
  password_hash text,
  browser_hash text,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null
);
create index links_user_idx on accounts.links (user_id, created_at desc);

create table accounts.sessions (
  token_hash text primary key,
  user_id uuid not null references accounts.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  -- 從信件連結登入的人，在這個時間之前可以直接設定新密碼
  reset_until timestamptz
);
create index sessions_user_idx on accounts.sessions (user_id);

create function accounts.hash_password(p_password text) returns text
language sql volatile set search_path = '' as
$$ select accounts.crypt(p_password, accounts.gen_salt('bf', 11)) $$;

-- 註冊。result：sent（寄驗證信）、exists（已經有驗證過的帳號，改寄「你已經有帳號」）。
create function public.account_sign_up(p_email text, p_password text, p_browser text, p_token text)
returns text
language plpgsql security definer set search_path = '' as
$$
declare
  v_hash text := accounts.hash_password(p_password); -- 不論帳號在不在都算一次，花的時間才一樣
  v_user accounts.users;
begin
  insert into accounts.users (email) values (p_email) on conflict (email) do nothing;
  select * into strict v_user from accounts.users u where u.email = p_email for update;
  if v_user.verified_at is not null then
    return 'exists';
  end if;
  insert into accounts.links (token_hash, user_id, kind, password_hash, browser_hash, expires_at)
  values (p_token, v_user.id, 'email', v_hash, p_browser, now() + interval '24 hours');
  return 'sent';
end;
$$;

-- 重寄驗證信或申請重設密碼。回傳要不要寄信。
create function public.account_new_link(p_email text, p_kind text, p_browser text, p_token text)
returns boolean
language plpgsql security definer set search_path = '' as
$$
declare
  v_user accounts.users;
  v_hash text;
begin
  select * into v_user from accounts.users u where u.email = p_email for update;
  if not found or (p_kind = 'email' and v_user.verified_at is not null) then
    return false;
  end if;
  if p_kind = 'email' then
    -- 只沿用同一個瀏覽器註冊時填的密碼
    select l.password_hash into v_hash from accounts.links l
    where l.user_id = v_user.id and l.kind = 'email' and l.browser_hash = p_browser
    order by l.created_at desc limit 1;
  end if;
  insert into accounts.links (token_hash, user_id, kind, password_hash, browser_hash, expires_at)
  values (p_token, v_user.id, p_kind, v_hash, case when v_hash is null then null else p_browser end,
          now() + case p_kind when 'email' then interval '24 hours' else interval '1 hour' end);
  return true;
end;
$$;

-- 使用信件連結並登入。result：verified（完成）、set_password（要設定密碼）、expired。
create function public.account_confirm(p_kind text, p_token text, p_browser text, p_session text)
returns text
language plpgsql security definer set search_path = '' as
$$
declare
  v_user accounts.users;
  v_link accounts.links;
  v_known boolean;
begin
  -- 和註冊一樣先鎖使用者再動連結，同時操作才不會互相卡死。
  select u.* into v_user from accounts.users u
  where u.id = (select l.user_id from accounts.links l where l.token_hash = p_token and l.kind = p_kind)
  for update;
  if not found then
    return 'expired';
  end if;
  delete from accounts.links l where l.token_hash = p_token and l.kind = p_kind and l.expires_at > now() returning l.* into v_link;
  if not found or (p_kind = 'email' and v_user.verified_at is not null) then
    return 'expired';
  end if;

  v_known := p_kind = 'email' and coalesce(v_link.password_hash is not null and v_link.browser_hash = p_browser, false);
  update accounts.users u
  set verified_at = coalesce(u.verified_at, now()),
      password_hash = case when p_kind = 'email' then case when v_known then v_link.password_hash end else u.password_hash end
  where u.id = v_user.id;
  delete from accounts.links l where l.user_id = v_user.id;
  insert into accounts.sessions (token_hash, user_id, reset_until)
  values (p_session, v_user.id, case when v_known then null else now() + interval '1 hour' end);
  return case when v_known then 'verified' else 'set_password' end;
end;
$$;

-- 密碼登入。result：ok、unverified（密碼正確但還沒驗證信箱）、bad。
create function public.account_sign_in(p_email text, p_password text, p_session text)
returns text
language plpgsql security definer set search_path = '' as
$$
declare
  v_user accounts.users;
  v_hash text;
begin
  select * into v_user from accounts.users u where u.email = p_email;
  if v_user.verified_at is null then
    select l.password_hash into v_hash from accounts.links l
    where l.user_id = v_user.id and l.kind = 'email' and l.password_hash is not null and l.expires_at > now()
    order by l.created_at desc limit 1;
  else
    v_hash := v_user.password_hash;
  end if;
  -- 沒有這個帳號也照樣比對一次，回應時間不會透露信箱有沒有註冊。
  if v_hash is null then
    perform accounts.hash_password(p_password);
    return 'bad';
  end if;
  if accounts.crypt(p_password, v_hash) <> v_hash then
    return 'bad';
  end if;
  if v_user.verified_at is null then
    return 'unverified';
  end if;
  insert into accounts.sessions (token_hash, user_id) values (p_session, v_user.id);
  return 'ok';
end;
$$;

-- 用登入憑證查使用者。常用的登入會自動延長，30 天沒用就失效。
create function public.account_session(p_session text)
returns table (user_id uuid, email text, can_reset boolean)
language plpgsql security definer set search_path = '' as
$$
begin
  update accounts.sessions s set expires_at = now() + interval '30 days'
  where s.token_hash = p_session and s.expires_at > now() and s.expires_at < now() + interval '29 days';
  return query
    select u.id, u.email, coalesce(s.reset_until > now(), false)
    from accounts.sessions s join accounts.users u on u.id = s.user_id
    where s.token_hash = p_session and s.expires_at > now();
end;
$$;

-- 設定新密碼（只限剛從信件連結登入的人），並登出其他裝置。result：ok、same（和舊密碼一樣）、expired。
create function public.account_set_password(p_session text, p_password text)
returns text
language plpgsql security definer set search_path = '' as
$$
declare
  v_user accounts.users;
begin
  select u.* into v_user from accounts.users u
  where u.id = (select s.user_id from accounts.sessions s
                where s.token_hash = p_session and s.expires_at > now() and s.reset_until > now())
  for update;
  if not found then
    return 'expired';
  end if;
  if v_user.password_hash is not null and accounts.crypt(p_password, v_user.password_hash) = v_user.password_hash then
    return 'same';
  end if;
  -- 鎖住使用者後再確認一次：同一個連結同時送出兩次，只有第一次算數。
  update accounts.sessions s set reset_until = null where s.token_hash = p_session and s.reset_until > now();
  if not found then
    return 'expired';
  end if;
  update accounts.users u set password_hash = accounts.hash_password(p_password) where u.id = v_user.id;
  delete from accounts.sessions s where s.user_id = v_user.id and s.token_hash <> p_session;
  delete from accounts.links l where l.user_id = v_user.id;
  return 'ok';
end;
$$;

create function public.account_sign_out(p_session text)
returns void
language sql security definer set search_path = '' as
$$ delete from accounts.sessions s where s.token_hash = p_session $$;

-- 排程清理：過期的登入與連結、7 天內沒完成驗證的帳號。
create function public.account_purge()
returns void
language sql security definer set search_path = '' as
$$
  delete from accounts.sessions s where s.expires_at < now();
  delete from accounts.links l where l.expires_at < now();
  delete from accounts.users u
  where u.verified_at is null and u.created_at < now() - interval '7 days'
    and not exists (select 1 from accounts.links l where l.user_id = u.id);
$$;

do $$
declare
  f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_catalog.pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.proname like 'account\_%' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
