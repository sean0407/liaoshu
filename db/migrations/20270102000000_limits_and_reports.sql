-- 免費額度（活動登記、粉絲人數、同時上線的活動）、額度用完的通知、停用濫用的帳號、檢舉活動。
--
-- 回滾：drop trigger page_entries_count on public.page_entries; drop function public.count_page_entry(), public.page_room(uuid, date),
--   public.claim_limit_notices(date, jsonb), public.report_page(text, text, text, text), public.set_suspended(uuid, text), public.set_page_blocked(uuid, boolean);
--   drop table public.limit_notices, public.page_reports; alter table public.workspaces drop column suspended_at, drop column suspended_reason;
--   alter table public.activity_pages drop column blocked_at; delete from public.usage_counters where kind = 'entry'; 再把 usage_counters_kind_check 改回來。

alter table public.usage_counters drop constraint usage_counters_kind_check;
alter table public.usage_counters add constraint usage_counters_kind_check
  check (kind in ('trigger_live', 'ai_live', 'ai_simulated', 'page_ai', 'rewrite_ai', 'entry'));

alter table public.workspaces add column suspended_at timestamptz, add column suspended_reason text check (char_length(suspended_reason) <= 300);
grant select (suspended_at) on public.workspaces to authenticated;

-- 平台停用的活動：不能再上線，公開頁打不開
alter table public.activity_pages add column blocked_at timestamptz,
  add constraint activity_pages_blocked_check check (blocked_at is null or status <> 'live');
grant select (blocked_at) on public.activity_pages to authenticated;

-- 登記完成才算一筆，記在用量表：刪除粉絲或活動都不會讓用量歸零。停用的活動不能再完成登記。
create function public.count_page_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.activity_pages a join public.workspaces w on w.id = a.workspace_id
    where a.id = new.page_id and (a.blocked_at is not null or w.suspended_at is not null)
  ) then
    raise exception 'page_blocked';
  end if;
  insert into public.usage_counters as u (workspace_id, month, kind, count)
  values (new.workspace_id, date_trunc('month', now() at time zone 'Asia/Taipei')::date, 'entry', 1)
  on conflict (workspace_id, month, kind) do update set count = u.count + 1;
  return null;
end;
$$;
create trigger page_entries_count after update of confirmed_at on public.page_entries
  for each row when (old.confirmed_at is null and new.confirmed_at is not null) execute function public.count_page_entry();

-- 目前用了多少。LINE 好友自己加進來的不算在粉絲人數裡。
create function public.page_room(p_workspace uuid, p_month date)
returns table (entries int, fans int)
language sql
stable
set search_path = ''
as $$
  select
    coalesce((select u.count from public.usage_counters u where u.workspace_id = p_workspace and u.month = p_month and u.kind = 'entry'), 0),
    (select count(*)::int from public.people p where p.workspace_id = p_workspace and p.source is null);
$$;

-- ───────── 額度用完的通知 ─────────

create table public.limit_notices (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  month date not null,
  kind text not null check (kind in ('entry', 'fans', 'trigger_live', 'ai_live')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, month, kind)
);
alter table public.limit_notices enable row level security;
revoke all on public.limit_notices from anonymous, authenticated;
grant all on public.limit_notices to service_role;

-- p_limits：{方案: {項目: 上限}}。每個工作區每個月每一項只通知一次；信沒寄成功時由程式刪掉紀錄，下次再寄。
create function public.claim_limit_notices(p_month date, p_limits jsonb)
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
    order by w.id
    limit 3
    on conflict do nothing
    returning limit_notices.workspace_id, limit_notices.kind
  )
  select f.workspace_id, f.kind, array(select e from public.workspace_owner_emails(f.workspace_id) e) from fresh f;
$$;

-- ───────── 檢舉 ─────────

create table public.page_reports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  page_id uuid not null,
  reason text not null check (reason in ('fake', 'scam', 'illegal', 'draw', 'other')),
  detail text not null default '' check (char_length(detail) <= 1000),
  -- 來源的雜湊，同一個來源對同一個活動只算一次
  reporter text not null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  foreign key (workspace_id, page_id) references public.activity_pages (workspace_id, id) on delete cascade,
  unique (page_id, reporter)
);
create index page_reports_open_idx on public.page_reports (created_at) where resolved_at is null;
alter table public.page_reports enable row level security;
revoke all on public.page_reports from anonymous, authenticated;
grant all on public.page_reports to service_role;

-- 回傳 'first'（這個活動目前唯一沒處理的檢舉，要通知平台）、'more' 或 'missing'
create function public.report_page(p_slug text, p_reason text, p_detail text, p_reporter text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_page public.activity_pages;
begin
  select * into v_page from public.activity_pages a where a.slug = p_slug and a.status <> 'draft' for no key update;
  if not found then
    return 'missing';
  end if;
  insert into public.page_reports (workspace_id, page_id, reason, detail, reporter)
  values (v_page.workspace_id, v_page.id, p_reason, p_detail, p_reporter)
  on conflict (page_id, reporter) do nothing;
  if found and (select count(*) from public.page_reports r where r.page_id = v_page.id and r.resolved_at is null) = 1 then
    return 'first';
  end if;
  return 'more';
end;
$$;

-- p_reason 是 null 時恢復。停用後：活動頁打不開、收到的事件不處理、還沒送出的訊息與群發全部停止。
create function public.set_suspended(p_workspace uuid, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.workspaces w
  set suspended_at = case when p_reason is null then null else coalesce(w.suspended_at, now()) end, suspended_reason = p_reason
  where w.id = p_workspace;
  if not found then
    return false;
  end if;
  if p_reason is not null then
    perform public.stop_broadcast(p_workspace, b.id, '帳號已停用') from public.broadcasts b where b.workspace_id = p_workspace and b.status = 'sending';
    update public.messages m set status = 'failed', error = '帳號已停用' where m.workspace_id = p_workspace and m.status in ('held', 'queued');
    update public.page_reports r set resolved_at = now() where r.workspace_id = p_workspace and r.resolved_at is null;
  end if;
  return true;
end;
$$;

create function public.set_page_blocked(p_page uuid, p_blocked boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.activity_pages a
  set blocked_at = case when p_blocked then coalesce(a.blocked_at, now()) end, status = case when p_blocked and a.status = 'live' then 'paused' else a.status end
  where a.id = p_page;
  if not found then
    return false;
  end if;
  update public.page_reports r set resolved_at = now() where r.page_id = p_page and r.resolved_at is null;
  return true;
end;
$$;

revoke execute on function public.count_page_entry(), public.page_room(uuid, date), public.claim_limit_notices(date, jsonb), public.report_page(text, text, text, text),
  public.set_suspended(uuid, text), public.set_page_blocked(uuid, boolean) from public, anonymous, authenticated;
grant execute on function public.page_room(uuid, date) to authenticated;
grant execute on function public.page_room(uuid, date), public.claim_limit_notices(date, jsonb), public.report_page(text, text, text, text),
  public.set_suspended(uuid, text), public.set_page_blocked(uuid, boolean) to service_role;
