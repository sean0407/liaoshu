-- 商家自己刪除帳號。先停用（活動、回覆、群發立刻停，所有裝置登出），撤掉社群連線後再刪除全部資料；中途失敗時由排程接著做完。
-- 另外記下每一筆刪掉的帳號與粉絲（ops.erased），從備份還原後才能再刪一次。
-- 回滾：drop function public.account_close(text, text), public.accounts_closing(int), public.account_erase(uuid), public.account_forget(uuid), public.erased_waiting(int), public.erased_sent(bigint[]);
--   把 20261202000000_accounts.sql 的 account_sign_in、account_new_link 與 20261229010000_page_line_fixes.sql 的 merge_people 建回來；
--   drop function ops.note_erased(), ops.note_email_cleared(), ops.new_email_id() cascade; drop table ops.erased, ops.erased_batch; alter table public.contacts drop column email_id; alter table accounts.users drop column closing_at, drop column closing_claimed_at;

alter table accounts.users add column closing_at timestamptz;
-- 最近一次有人開始處理的時間：立刻執行的和排程的不會同時做同一個帳號
alter table accounts.users add column closing_claimed_at timestamptz;
create index users_closing_idx on accounts.users (closing_at) where closing_at is not null;

-- 輸入密碼確認後開始刪除。result：ok、bad（密碼不對）、admin（平台管理員要先移除身分）、expired。
create function public.account_close(p_session text, p_password text)
returns text
language plpgsql security definer set search_path = '' as
$$
declare
  v_user accounts.users;
begin
  select u.* into v_user from accounts.users u
  where u.id = (select s.user_id from accounts.sessions s where s.token_hash = p_session and s.expires_at > now())
  for update;
  if not found then
    return 'expired';
  end if;
  if v_user.password_hash is null or accounts.crypt(p_password, v_user.password_hash) is distinct from v_user.password_hash then
    return 'bad';
  end if;
  if exists (select 1 from public.platform_admins a where a.user_id = v_user.id) then
    return 'admin';
  end if;
  update accounts.users u set closing_at = now() where u.id = v_user.id;
  perform public.set_suspended(w.id, '商家刪除帳號') from public.workspaces w where w.created_by = v_user.id;
  delete from accounts.sessions s where s.user_id = v_user.id;
  delete from accounts.links l where l.user_id = v_user.id;
  return 'ok';
end;
$$;

-- 認領還沒刪完的帳號，以及要先撤掉的 Instagram、Facebook 連線。認領 5 分鐘內別人拿不到；
-- 先處理最久沒處理的，一個帳號一直失敗也不會擋住其他人。
create function public.accounts_closing(p_limit int)
returns table (user_id uuid, email text, closing_at timestamptz, channels jsonb)
language sql volatile security definer set search_path = '' as
$$
  with claimed as (
    update accounts.users u set closing_claimed_at = clock_timestamp()
    where u.id in (
      select x.id from accounts.users x
      where x.closing_at is not null and (x.closing_claimed_at is null or x.closing_claimed_at < now() - interval '5 minutes')
      order by x.closing_claimed_at nulls first, x.closing_at limit p_limit for update skip locked
    )
    returning u.id, u.email, u.closing_at
  )
  select u.id, u.email, u.closing_at, coalesce((
    select jsonb_agg(jsonb_build_object('id', c.id, 'external', c.external_id, 'token', s.access_token_enc))
    from public.workspaces w
    join public.channels c on c.workspace_id = w.id and c.mode = 'live' and c.platform in ('instagram', 'facebook')
    join public.channel_secrets s on s.channel_id = c.id
    where w.created_by = u.id
  ), '[]')
  from claimed u;
$$;

-- 刪除使用者建立的商家，其餘資料表跟著一起刪除。只刪已經開始刪除的帳號，可以重複執行。
-- 登入的 Email 先留著，等通知信寄出後由 account_forget 刪除。
create function public.account_erase(p_user uuid)
returns boolean
language plpgsql security definer set search_path = '' as
$$
begin
  perform 1 from accounts.users u where u.id = p_user and u.closing_at is not null for update;
  if not found then
    return false;
  end if;
  -- 次數紀錄沒有關聯到商家，但名稱裡有編號
  delete from public.rate_limits r using public.workspaces w
  where w.created_by = p_user
    and (r.key = 'workspace:' || w.id or r.key in (select 'page:' || p.id from public.activity_pages p where p.workspace_id = w.id));
  delete from public.workspaces w where w.created_by = p_user;
  insert into ops.erased (value) select 'account:' || p_user where not exists (select 1 from ops.erased e where e.value = 'account:' || p_user);
  return true;
end;
$$;

create function public.account_forget(p_user uuid)
returns void
language sql security definer set search_path = '' as
$$ delete from accounts.users u where u.id = p_user and u.closing_at is not null and not exists (select 1 from public.workspaces w where w.created_by = u.id) $$;

-- 刪掉了哪些，只有隨機編號。和刪除在同一筆交易裡記下，再由網站送到資料庫以外保存（src/lib/erased.ts）。
-- 備份只留 14 天，更早的紀錄用不到。
-- value：account、channel、page、entry、person、contact 加編號；email 是「這一個 Email 清掉了」（contacts.email_id）；merge 是「前面的粉絲併進後面的」；
--   password 是「這個帳號換過密碼」；factor 是「開啟或關閉過兩步驟驗證」；code 是「這組備用碼用掉了」。
-- batch：送出時的批號，從 1 開始連續，還原時才看得出有沒有少一批。
create table ops.erased (
  seq bigint generated always as identity primary key,
  value text not null,
  at timestamptz not null default now(),
  batch bigint,
  sent_at timestamptz
);
create table ops.erased_batch (one boolean primary key default true check (one), last bigint not null default 0);
insert into ops.erased_batch default values;
create index erased_waiting_idx on ops.erased (seq) where sent_at is null;
create index erased_value_idx on ops.erased (value);

-- 商家整個刪掉時，底下的資料不必一筆一筆記
create function ops.note_erased()
returns trigger
language plpgsql security definer set search_path = '' as
$$
begin
  if tg_argv[0] = 'person' and current_setting('ops.merging', true) = 'on' then
    return null;
  end if;
  -- 社群帳號整個移除時，底下的對話也不必一筆一筆記
  if tg_argv[0] = 'contact' then
    insert into ops.erased (value)
    select 'contact:' || g.id from gone g where exists (select 1 from public.channels c where c.id = g.channel_id);
    return null;
  end if;
  insert into ops.erased (value)
  select tg_argv[0] || ':' || g.id from gone g where exists (select 1 from public.workspaces w where w.id = g.workspace_id);
  return null;
end;
$$;
create trigger note_erased after delete on public.channels referencing old table as gone for each statement execute function ops.note_erased('channel');
create trigger note_erased after delete on public.activity_pages referencing old table as gone for each statement execute function ops.note_erased('page');
create trigger note_erased after delete on public.page_entries referencing old table as gone for each statement execute function ops.note_erased('entry');
create trigger note_erased after delete on public.people referencing old table as gone for each statement execute function ops.note_erased('person');
create trigger note_erased after delete on public.contacts referencing old table as gone for each statement execute function ops.note_erased('contact');

-- 對話裡的 Email 每換一次就有新的編號：還原後只清掉當時刪除的那一個，不會清到別的
alter table public.contacts add column email_id uuid;
update public.contacts set email_id = gen_random_uuid() where email is not null;
create function ops.new_email_id()
returns trigger
language plpgsql set search_path = '' as
$$
begin
  if new.email is null then
    new.email_id := null;
  elsif tg_op = 'INSERT' or new.email is distinct from old.email then
    new.email_id := gen_random_uuid();
  end if;
  return new;
end;
$$;
create trigger new_email_id before insert or update of email on public.contacts for each row execute function ops.new_email_id();

create function ops.note_email_cleared()
returns trigger
language plpgsql security definer set search_path = '' as
$$
begin
  insert into ops.erased (value) values ('email:' || old.email_id);
  return null;
end;
$$;
create trigger note_email_cleared after update of email on public.contacts for each row
  when (old.email is not null and new.email is null) execute function ops.note_email_cleared();

-- 還沒送出的，每批最多 100 筆。批號給了就固定，重送時內容一樣。
create function public.erased_waiting(p_batches int)
returns table (batch bigint, items text[])
language plpgsql security definer set search_path = '' as
$$
declare
  v_last bigint;
begin
  delete from ops.erased e where e.at < now() - interval '15 days';
  -- 同時有兩邊在送時，一次只有一邊給批號
  select b.last into v_last from ops.erased_batch b for update;
  with waiting as (
    select e.seq, v_last + 1 + (row_number() over (order by e.seq) - 1) / 100 as n
    from ops.erased e where e.batch is null order by e.seq limit p_batches * 100
  ), numbered as (
    update ops.erased e set batch = w.n from waiting w where w.seq = e.seq returning w.n
  )
  update ops.erased_batch b set last = (select max(x.n) from numbered x) where exists (select 1 from numbered);
  return query
    select e.batch, array_agg(e.value order by e.seq) from ops.erased e
    where e.sent_at is null and e.batch is not null group by e.batch order by e.batch limit p_batches;
end;
$$;

create function public.erased_sent(p_batches bigint[])
returns void
language sql security definer set search_path = '' as
$$ update ops.erased e set sent_at = now() where e.batch = any(p_batches) and e.sent_at is null $$;

-- 只多了「記下誰併進誰」：還原後要刪的人，可能是當時還沒合併的兩筆
CREATE OR REPLACE FUNCTION public.merge_people(p_from uuid, p_into uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_from public.people;
  v_into public.people;
begin
  if p_from = p_into then
    return true;
  end if;
  -- 和開獎用同一把鎖（活動），開獎途中不會少一個人或多一個人。
  perform 1 from public.activity_pages a
  where a.id in (select e.page_id from public.page_entries e where e.person_id in (p_from, p_into))
  order by a.id for share;
  -- 固定照編號順序鎖，兩邊同時合併才不會互相卡死。
  perform 1 from public.people p where p.id in (p_from, p_into) order by p.id for update;
  select * into v_from from public.people p where p.id = p_from;
  select * into v_into from public.people p where p.id = p_into;
  if v_from.id is null or v_into.id is null or v_from.workspace_id <> v_into.workspace_id then
    return false;
  end if;
  -- 兩邊各有不同的信箱，或在同一個官方帳號各有一個 LINE：可能是兩個人，不併。
  if exists (
    select 1 from public.contact_points x join public.contact_points y on y.kind = x.kind
    where x.person_id = p_from and y.person_id = p_into
      and (x.kind = 'email' or split_part(x.value_key, ':', 1) = split_part(y.value_key, ':', 1))
  ) then
    return false;
  end if;
  -- 兩邊都在同一個抽獎得過獎：紀錄不能改，不併。
  if exists (
    select 1 from public.page_draw_winners x join public.page_draw_winners y on y.page_id = x.page_id
    where x.person_id = p_from and y.person_id = p_into
  ) then
    return false;
  end if;

  update public.contacts c set person_id = p_into where c.person_id = p_from;
  update public.contact_points cp set person_id = p_into where cp.person_id = p_from;
  update public.page_entries e set person_id = p_into where e.person_id = p_from;
  update public.page_draw_winners w set person_id = p_into where w.person_id = p_from;
  update public.people p
  set display_name = coalesce(v_into.display_name, v_from.display_name),
      tags = (
        select coalesce(array_agg(t.tag order by t.pos), '{}')
        from (
          select u.tag, min(u.pos) as pos
          from unnest(v_into.tags || v_from.tags) with ordinality as u (tag, pos)
          group by u.tag
        ) t
      ),
      -- 來源跟著最早能聯絡到他的那一次
      source_page_id = case when v_into.first_reachable_at is null or v_from.first_reachable_at < v_into.first_reachable_at then v_from.source_page_id else v_into.source_page_id end,
      source = case when v_into.first_reachable_at is null or v_from.first_reachable_at < v_into.first_reachable_at then v_from.source else v_into.source end,
      first_reachable_at = least(v_into.first_reachable_at, v_from.first_reachable_at)
  where p.id = p_into;
  insert into ops.erased (value) values ('merge:' || p_from || ':' || p_into);
  perform set_config('ops.merging', 'on', true);
  delete from public.people p where p.id = p_from;
  perform set_config('ops.merging', '', true);
  return true;
end;
$function$;

-- 只多了「正在刪除的帳號不能再要重設密碼的連結」
CREATE OR REPLACE FUNCTION public.account_new_link(p_email text, p_kind text, p_browser text, p_token text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user accounts.users;
  v_hash text;
begin
  select * into v_user from accounts.users u where u.email = p_email for update;
  if not found or v_user.closing_at is not null or (p_kind = 'email' and v_user.verified_at is not null) then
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
$function$;

-- 只多了「正在刪除的帳號不能登入」
create or replace function public.account_sign_in(p_email text, p_password text, p_session text)
returns text
language plpgsql security definer set search_path = '' as
$$
declare
  v_id uuid;
  v_hash text;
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
  insert into accounts.sessions (token_hash, user_id) values (p_session, v_id);
  return 'ok';
end;
$$;

revoke execute on function public.account_close(text, text), public.accounts_closing(int), public.account_erase(uuid), public.account_forget(uuid),
  public.erased_waiting(int), public.erased_sent(bigint[]), ops.note_erased(), ops.note_email_cleared(), ops.new_email_id() from public, anonymous, authenticated;
grant execute on function public.account_close(text, text), public.accounts_closing(int), public.account_erase(uuid), public.account_forget(uuid),
  public.erased_waiting(int), public.erased_sent(bigint[]) to service_role;
