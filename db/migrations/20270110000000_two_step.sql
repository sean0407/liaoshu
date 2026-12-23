-- 兩步驟驗證：密碼之外，再輸入手機驗證 App 的 6 位數或備用碼。
-- 沒完成第二步的登入（pending）等同沒登入，10 分鐘就失效；從重設密碼信進來也一樣要過第二步。
-- 平台管理員沒開啟就進不了平台管理。驗證碼由 src/lib/two-step.ts 比對，這裡保證同一個碼只能用一次。
--
-- 手機和備用碼都不見時，由平台管理員確認本人後執行（備用碼會一起刪除）：
--   delete from accounts.second_factors where user_id = (select id from accounts.users where email = '…');
--
-- 回滾：drop function public.account_two_step(text), public.account_two_step_start(text, text, text), public.account_two_step_enable(text, text, bigint, text[]),
--   public.account_two_step_pass(text, bigint, text), public.account_two_step_disable(text, text, bigint, text), public.platform_admin_state(uuid), accounts.use_second_factor(uuid, bigint, text), accounts.lock_session_user(text);
--   account_confirm、account_session、account_set_password 用 20261202000000_accounts.sql 的版本，account_sign_in、account_close 用 20270109000000_close_account.sql 的版本建回來；
--   delete from accounts.sessions where pending; alter table accounts.sessions drop column pending; drop table accounts.recovery_codes, accounts.second_factors; drop function ops.note_factor_removed();

create table accounts.second_factors (
  user_id uuid primary key references accounts.users (id) on delete cascade,
  secret_enc text not null,
  created_at timestamptz not null default now(),
  -- 輸入第一個正確的驗證碼之後才算開啟
  enabled_at timestamptz,
  -- 用過的最後一個時間區間（每 30 秒一個），同一個碼不能再用
  last_step bigint not null default 0
);
create table accounts.recovery_codes (
  user_id uuid not null references accounts.second_factors (user_id) on delete cascade,
  code_hash text not null,
  -- 用掉時記下的編號（ops.erased），從備份還原後才知道不能再用
  id uuid not null default gen_random_uuid(),
  used_at timestamptz,
  primary key (user_id, code_hash)
);
alter table accounts.sessions add column pending boolean not null default false;

-- 關閉時記下來，從備份還原後才知道原本那一組不能再用。用 trigger，管理員手動刪除時也記得到；整個帳號刪除時不用記。
create function ops.note_factor_removed()
returns trigger
language plpgsql security definer set search_path = '' as
$$
begin
  insert into ops.erased (value) select 'factor:' || u.id from accounts.users u where u.id = old.user_id and u.closing_at is null;
  return null;
end;
$$;
revoke execute on function ops.note_factor_removed() from public, anonymous, authenticated;
create trigger note_factor_removed after delete on accounts.second_factors for each row
  when (old.enabled_at is not null) execute function ops.note_factor_removed();

-- 用掉一個驗證碼（p_step）或備用碼（p_code），只有第一次會成功
create function accounts.use_second_factor(p_user uuid, p_step bigint, p_code text)
returns boolean
language plpgsql set search_path = '' as
$$
declare
  v_code uuid;
begin
  if p_step is not null then
    update accounts.second_factors f set last_step = p_step where f.user_id = p_user and f.enabled_at is not null and f.last_step < p_step;
    if found then
      return true;
    end if;
  end if;
  update accounts.recovery_codes c set used_at = now() where c.user_id = p_user and c.code_hash = p_code and c.used_at is null returning c.id into v_code;
  if v_code is null then
    return false;
  end if;
  insert into ops.erased (value) values ('code:' || v_code);
  return true;
end;
$$;

-- 鎖住這個登入的使用者。等鎖的時候，別的裝置可能剛重設密碼並登出這裡，所以拿到鎖之後再確認一次登入還在。
create function accounts.lock_session_user(p_session text)
returns accounts.users
language plpgsql set search_path = '' as
$$
declare
  v_user accounts.users;
begin
  select u.* into v_user from accounts.users u
  where u.id = (select s.user_id from accounts.sessions s where s.token_hash = p_session)
  for update;
  if exists (select 1 from accounts.sessions s where s.token_hash = p_session and s.user_id = v_user.id and s.expires_at > now() and not s.pending) then
    return v_user;
  end if;
  return null;
end;
$$;

-- 這個登入目前的狀態。只有這個函式認得還沒過第二步的登入。
create function public.account_two_step(p_session text)
returns table (user_id uuid, email text, pending boolean, can_reset boolean, secret_enc text, enabled boolean, codes_left int)
language sql stable security definer set search_path = '' as
$$
  select u.id, u.email, s.pending, coalesce(s.reset_until > now(), false), f.secret_enc, f.enabled_at is not null,
    (select count(*)::int from accounts.recovery_codes c where c.user_id = u.id and c.used_at is null)
  from accounts.sessions s
  join accounts.users u on u.id = s.user_id
  left join accounts.second_factors f on f.user_id = u.id
  where s.token_hash = p_session and s.expires_at > now();
$$;

-- 確認密碼，存下新的密鑰，等使用者輸入第一個驗證碼。result：ok、bad、on（已經開啟）、expired。
create function public.account_two_step_start(p_session text, p_password text, p_secret_enc text)
returns text
language plpgsql security definer set search_path = '' as
$$
declare
  v_user accounts.users;
begin
  v_user := accounts.lock_session_user(p_session);
  if v_user.id is null then
    return 'expired';
  end if;
  if v_user.password_hash is null or accounts.crypt(p_password, v_user.password_hash) is distinct from v_user.password_hash then
    return 'bad';
  end if;
  insert into accounts.second_factors as f (user_id, secret_enc) values (v_user.id, p_secret_enc)
  on conflict (user_id) do update set secret_enc = excluded.secret_enc, created_at = now() where f.enabled_at is null;
  return case when found then 'ok' else 'on' end;
end;
$$;

-- 第一個驗證碼正確後開啟：存下備用碼、登出其他裝置。result：ok、expired（登入失效、超過 1 小時或密鑰換過了）。
create function public.account_two_step_enable(p_session text, p_secret_enc text, p_step bigint, p_codes text[])
returns text
language plpgsql security definer set search_path = '' as
$$
declare
  v_user uuid;
begin
  -- 先鎖使用者：同時用密碼登入的人，不是在這之後被登出，就是要過第二步
  v_user := (accounts.lock_session_user(p_session)).id;
  update accounts.second_factors f set enabled_at = now(), last_step = p_step
  where f.user_id = v_user and f.enabled_at is null and f.secret_enc = p_secret_enc and f.created_at > now() - interval '1 hour';
  if not found then
    return 'expired';
  end if;
  insert into accounts.recovery_codes (user_id, code_hash) select v_user, unnest(p_codes);
  delete from accounts.sessions s where s.user_id = v_user and s.token_hash <> p_session;
  delete from accounts.links l where l.user_id = v_user;
  insert into ops.erased (value) values ('factor:' || v_user);
  return 'ok';
end;
$$;

-- 登入的第二步。result：ok、bad、expired。
create function public.account_two_step_pass(p_session text, p_step bigint, p_code text)
returns text
language plpgsql security definer set search_path = '' as
$$
declare
  v_user uuid;
begin
  select s.user_id into v_user from accounts.sessions s
  where s.token_hash = p_session and s.expires_at > now() and s.pending for update;
  if not found then
    return 'expired';
  end if;
  if not accounts.use_second_factor(v_user, p_step, p_code) then
    return 'bad';
  end if;
  update accounts.sessions s set pending = false, expires_at = now() + interval '30 days' where s.token_hash = p_session;
  return 'ok';
end;
$$;

-- 關閉。要密碼，也要驗證碼或備用碼。result：ok、bad、expired。
create function public.account_two_step_disable(p_session text, p_password text, p_step bigint, p_code text)
returns text
language plpgsql security definer set search_path = '' as
$$
declare
  v_user accounts.users;
begin
  v_user := accounts.lock_session_user(p_session);
  if v_user.id is null then
    return 'expired';
  end if;
  if v_user.password_hash is null or accounts.crypt(p_password, v_user.password_hash) is distinct from v_user.password_hash then
    return 'bad';
  end if;
  -- 密碼對了才用掉驗證碼
  if not accounts.use_second_factor(v_user.id, p_step, p_code) then
    return 'bad';
  end if;
  delete from accounts.second_factors f where f.user_id = v_user.id;
  return 'ok';
end;
$$;

-- 能不能進平台管理：none（不是管理員）、two_step（還沒開啟兩步驟驗證）、ok
create function public.platform_admin_state(p_user uuid)
returns text
language sql stable security definer set search_path = '' as
$$
  select case
    when not exists (select 1 from public.platform_admins a where a.user_id = p_user) then 'none'
    when not exists (select 1 from accounts.second_factors f where f.user_id = p_user and f.enabled_at is not null) then 'two_step'
    else 'ok' end;
$$;

-- 以下是原本的函式，只加上第二步的判斷。

-- result 多了 second（密碼或連結正確，還要第二步）
create or replace function public.account_sign_in(p_email text, p_password text, p_session text)
returns text
language plpgsql security definer set search_path = '' as
$$
declare
  v_id uuid;
  v_hash text;
  v_second boolean;
begin
  select u.id, u.password_hash into v_id, v_hash from accounts.users u where u.email = p_email and u.verified_at is not null;
  -- 沒有這個帳號也照樣比對一次，回應時間不會透露信箱有沒有註冊。
  if v_hash is null then
    perform accounts.hash_password(p_password);
    return 'bad';
  end if;
  if accounts.crypt(p_password, v_hash) <> v_hash then
    return 'bad';
  end if;
  -- 比對要花時間，這段期間密碼可能剛被重設。鎖住後再確認一次，舊密碼才不會在重設後留下登入。
  perform 1 from accounts.users u where u.id = v_id and u.password_hash = v_hash and u.closing_at is null for share;
  if not found then
    return 'bad';
  end if;
  v_second := exists (select 1 from accounts.second_factors f where f.user_id = v_id and f.enabled_at is not null);
  insert into accounts.sessions (token_hash, user_id, pending, expires_at)
  values (p_session, v_id, v_second, now() + case when v_second then interval '10 minutes' else interval '30 days' end);
  return case when v_second then 'second' else 'ok' end;
end;
$$;

create or replace function public.account_confirm(p_kind text, p_token text, p_browser text, p_session text)
returns text
language plpgsql security definer set search_path = '' as
$$
declare
  v_user accounts.users;
  v_link accounts.links;
  v_known boolean;
  v_second boolean;
begin
  -- 和註冊一樣先鎖使用者再動連結，同時操作才不會互相卡死。
  select u.* into v_user from accounts.users u
  where u.id = (select l.user_id from accounts.links l where l.token_hash = p_token and l.kind = p_kind)
  for update;
  if not found or v_user.closing_at is not null then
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
  v_second := exists (select 1 from accounts.second_factors f where f.user_id = v_user.id and f.enabled_at is not null);
  insert into accounts.sessions (token_hash, user_id, reset_until, pending, expires_at)
  values (p_session, v_user.id, case when v_known then null else now() + interval '1 hour' end,
          v_second, now() + case when v_second then interval '10 minutes' else interval '30 days' end);
  return case when v_second then 'second' when v_known then 'verified' else 'set_password' end;
end;
$$;

create or replace function public.account_session(p_session text)
returns table (user_id uuid, email text, can_reset boolean)
language plpgsql security definer set search_path = '' as
$$
begin
  update accounts.sessions s set expires_at = now() + interval '30 days'
  where s.token_hash = p_session and s.expires_at > now() and s.expires_at < now() + interval '29 days' and not s.pending;
  return query
    select u.id, u.email, coalesce(s.reset_until > now(), false)
    from accounts.sessions s join accounts.users u on u.id = s.user_id
    where s.token_hash = p_session and s.expires_at > now() and not s.pending;
end;
$$;

create or replace function public.account_set_password(p_session text, p_password text)
returns text
language plpgsql security definer set search_path = '' as
$$
declare
  v_user accounts.users;
begin
  select u.* into v_user from accounts.users u
  where u.id = (select s.user_id from accounts.sessions s
                where s.token_hash = p_session and s.expires_at > now() and s.reset_until > now() and not s.pending)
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
  -- 別的裝置設定到一半的兩步驟驗證也作廢
  delete from accounts.second_factors f where f.user_id = v_user.id and f.enabled_at is null;
  insert into ops.erased (value) values ('password:' || v_user.id);
  return 'ok';
end;
$$;

create or replace function public.account_close(p_session text, p_password text)
returns text
language plpgsql security definer set search_path = '' as
$$
declare
  v_user accounts.users;
begin
  v_user := accounts.lock_session_user(p_session);
  if v_user.id is null then
    return 'expired';
  end if;
  if v_user.password_hash is null or accounts.crypt(p_password, v_user.password_hash) is distinct from v_user.password_hash then
    return 'bad';
  end if;
  if exists (select 1 from public.platform_admins a where a.user_id = v_user.id) then
    return 'admin';
  end if;
  -- 之後不會再登入：寄出通知信之前只留 Email
  update accounts.users u set closing_at = now(), password_hash = null where u.id = v_user.id;
  delete from accounts.second_factors f where f.user_id = v_user.id;
  perform public.set_suspended(w.id, '商家刪除帳號') from public.workspaces w where w.created_by = v_user.id;
  delete from accounts.sessions s where s.user_id = v_user.id;
  delete from accounts.links l where l.user_id = v_user.id;
  return 'ok';
end;
$$;

revoke execute on function public.account_two_step(text), public.account_two_step_start(text, text, text), public.account_two_step_enable(text, text, bigint, text[]),
  public.account_two_step_pass(text, bigint, text), public.account_two_step_disable(text, text, bigint, text), public.platform_admin_state(uuid),
  accounts.use_second_factor(uuid, bigint, text), accounts.lock_session_user(text) from public, anonymous, authenticated;
grant execute on function public.account_two_step(text), public.account_two_step_start(text, text, text), public.account_two_step_enable(text, text, bigint, text[]),
  public.account_two_step_pass(text, bigint, text), public.account_two_step_disable(text, text, bigint, text), public.platform_admin_state(uuid) to service_role;
