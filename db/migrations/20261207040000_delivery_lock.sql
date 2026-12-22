-- 第四輪交叉審查後的補強：
-- 1. 送出佇列：鎖住顧客後才認領下一則訊息。同一位顧客同時只會有一則訊息在送出，兩個處理程序不會插隊。
-- 2. 用量佔用可以帶「用途代號」（例如哪一則私訊的 AI 回覆）：同一個代號只扣一次，
--    處理中途中斷、事件重試時不會重複扣額度。

-- ───────────────────────── 送出佇列 ─────────────────────────

create or replace function public.claim_next_message(p_contact uuid)
returns setof public.messages
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  -- 同一位顧客的認領排隊進行，「檢查有沒有送出中」與「認領」之間不會被插隊。
  perform 1 from public.contacts c where c.id = p_contact for update;
  if not found then
    return;
  end if;
  if exists (select 1 from public.messages m where m.contact_id = p_contact and m.status = 'sending') then
    return;
  end if;
  select m.id into v_id
  from public.messages m
  where m.contact_id = p_contact and m.status = 'queued'
  order by m.created_at, m.id
  limit 1;
  if v_id is null then
    return;
  end if;
  return query
    update public.messages m
    set status = 'sending', attempts = m.attempts + 1, sending_at = now()
    where m.id = v_id
    returning m.*;
end;
$$;

revoke execute on function public.claim_next_message(uuid) from public, anonymous, authenticated;
grant execute on function public.claim_next_message(uuid) to service_role;

-- ───────────────────────── 用量的用途代號 ─────────────────────────

create table public.usage_events (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  key text not null,
  month date not null,
  kind text not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, key)
);
alter table public.usage_events enable row level security;
revoke all on public.usage_events from anonymous, authenticated;

drop function public.consume_usage(uuid, date, text, int);
drop function public.release_usage(uuid, date, text);

-- 佔用一個額度：還在上限內就加 1 並回傳 true，否則不動並回傳 false。p_limit 為 null 代表不限。
-- 帶 p_key 時，同一個代號已經扣過就直接回傳 true，不再扣。
create or replace function public.consume_usage(p_workspace uuid, p_month date, p_kind text, p_limit int, p_key text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  if p_key is not null then
    -- 同一個代號的佔用排隊進行，避免同時進來的兩次都扣。
    perform pg_advisory_xact_lock(hashtextextended('usage:' || p_workspace::text || ':' || p_key, 0));
    if exists (select 1 from public.usage_events e where e.workspace_id = p_workspace and e.key = p_key) then
      return true;
    end if;
  end if;
  if p_limit is not null and p_limit <= 0 then
    return false;
  end if;
  insert into public.usage_counters as u (workspace_id, month, kind, count)
  values (p_workspace, p_month, p_kind, 1)
  on conflict (workspace_id, month, kind) do update
    set count = u.count + 1
    where p_limit is null or u.count < p_limit
  returning u.count into v_count;
  if v_count is null then
    return false;
  end if;
  if p_key is not null then
    insert into public.usage_events (workspace_id, key, month, kind) values (p_workspace, p_key, p_month, p_kind);
  end if;
  return true;
end;
$$;

-- 退回一個額度（佔用之後處理失敗時用）。帶 p_key 時只退這個代號扣過的那一次。
create or replace function public.release_usage(p_workspace uuid, p_month date, p_kind text, p_key text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_key is not null then
    delete from public.usage_events e where e.workspace_id = p_workspace and e.key = p_key;
    if not found then
      return;
    end if;
  end if;
  update public.usage_counters u
  set count = u.count - 1
  where u.workspace_id = p_workspace and u.month = p_month and u.kind = p_kind and u.count > 0;
end;
$$;

revoke execute on function public.consume_usage(uuid, date, text, int, text) from public, anonymous, authenticated;
grant execute on function public.consume_usage(uuid, date, text, int, text) to service_role;
revoke execute on function public.release_usage(uuid, date, text, text) from public, anonymous, authenticated;
grant execute on function public.release_usage(uuid, date, text, text) to service_role;
