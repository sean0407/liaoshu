-- 交叉審查後的補強：
-- 1. 方案用量改記在獨立的計數表，刪除活動、帳號或對話紀錄都不會讓用量歸零。
-- 2. 事件領取改用「領取時間」判斷逾時，避免重試時被兩個處理程序同時領到。
-- 3. 進站訊息以平台的訊息 ID 去重，事件重試不會重複記錄。
-- 4. 每位使用者先只能有一個工作區（後台還沒有切換工作區的功能）。

-- ───────────────────────── 用量計數 ─────────────────────────

create table public.usage_counters (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  -- 台灣時間當月 1 日
  month date not null,
  kind text not null check (kind in ('trigger_live', 'ai_live', 'ai_simulated')),
  count int not null default 0 check (count >= 0),
  primary key (workspace_id, month, kind)
);

alter table public.usage_counters enable row level security;
revoke all on public.usage_counters from anonymous, authenticated;
grant select on public.usage_counters to authenticated;
create policy usage_counters_select on public.usage_counters
  for select to authenticated using (public.is_member(workspace_id));

-- 佔用一個額度：還在上限內就加 1 並回傳 true，否則不動並回傳 false。
-- 檢查與累加在同一個指令裡完成，同時進來的事件不會一起超過上限。p_limit 為 null 代表不限。
create or replace function public.consume_usage(p_workspace uuid, p_month date, p_kind text, p_limit int)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  if p_limit is not null and p_limit <= 0 then
    return false;
  end if;
  insert into public.usage_counters as u (workspace_id, month, kind, count)
  values (p_workspace, p_month, p_kind, 1)
  on conflict (workspace_id, month, kind) do update
    set count = u.count + 1
    where p_limit is null or u.count < p_limit
  returning u.count into v_count;
  return v_count is not null;
end;
$$;

-- 退回一個額度（佔用之後處理失敗時用）。
create or replace function public.release_usage(p_workspace uuid, p_month date, p_kind text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.usage_counters u
  set count = u.count - 1
  where u.workspace_id = p_workspace and u.month = p_month and u.kind = p_kind and u.count > 0;
$$;

revoke execute on function public.consume_usage(uuid, date, text, int) from public, anonymous, authenticated;
grant execute on function public.consume_usage(uuid, date, text, int) to service_role;
revoke execute on function public.release_usage(uuid, date, text) from public, anonymous, authenticated;
grant execute on function public.release_usage(uuid, date, text) to service_role;

-- 把既有紀錄換算成計數（只計真實帳號的留言觸發與 AI 回覆、模擬帳號的 AI 回覆）。
insert into public.usage_counters (workspace_id, month, kind, count)
select h.workspace_id, date_trunc('month', h.created_at at time zone 'Asia/Taipei')::date, 'trigger_live', count(*)
from public.campaign_hits h
join public.contacts c on c.id = h.contact_id
join public.channels ch on ch.id = c.channel_id
where ch.mode = 'live'
group by 1, 2
on conflict do nothing;

insert into public.usage_counters (workspace_id, month, kind, count)
select m.workspace_id, date_trunc('month', m.created_at at time zone 'Asia/Taipei')::date,
  case when ch.mode = 'live' then 'ai_live' else 'ai_simulated' end, count(*)
from public.messages m
join public.channels ch on ch.id = m.channel_id
where m.source = 'ai'
group by 1, 2, 3
on conflict do nothing;

-- ───────────────────────── 事件領取 ─────────────────────────

alter table public.webhook_events add column claimed_at timestamptz;

create or replace function public.claim_webhook_event(p_id uuid)
returns setof public.webhook_events
language sql
security definer
set search_path = ''
as $$
  update public.webhook_events e
  set status = 'processing', attempts = e.attempts + 1, claimed_at = now()
  where e.id = p_id
    and (
      e.status in ('pending', 'failed')
      -- 處理到一半就中斷的事件，領取 5 分鐘後可以重新領取。
      or (e.status = 'processing' and coalesce(e.claimed_at, e.created_at) < now() - interval '5 minutes')
    )
    and e.attempts < 5
  returning e.*;
$$;

revoke execute on function public.claim_webhook_event(uuid) from public, anonymous, authenticated;
grant execute on function public.claim_webhook_event(uuid) to service_role;

-- ───────────────────────── 進站訊息去重 ─────────────────────────

create unique index messages_inbound_external_idx
  on public.messages (channel_id, external_id)
  where direction = 'in' and external_id is not null;

-- ───────────────────────── 工作區數量 ─────────────────────────

create or replace function public.create_workspace(p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_id uuid;
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;
  -- 後台一次只處理一個工作區，先限制每人一個，避免資料混在一起。
  if exists (select 1 from public.workspace_members m where m.user_id = v_user) then
    raise exception 'workspace limit reached';
  end if;
  insert into public.workspaces (name, created_by)
  values (btrim(p_name), v_user)
  returning id into v_id;
  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_id, v_user, 'owner');
  return v_id;
end;
$$;

revoke execute on function public.create_workspace(text) from public, anonymous;
grant execute on function public.create_workspace(text) to authenticated;
