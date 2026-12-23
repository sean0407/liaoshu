-- 平台管理的客戶總覽，以及總覽頁與平台管理共用的「開始的四步」。
--
-- 回滾：drop function public.platform_summary(timestamptz), public.platform_workspaces(timestamptz, text, int, int), public.setup_steps(uuid);
--   alter table public.workspaces drop column last_used_at;
--   finish_ai_call 換回 20261225000000_ai_budget.sql 的版本。

-- 客戶最近一次打開後台的時間，由 src/lib/auth.ts 記錄，一小時最多記一次。
alter table public.workspaces add column last_used_at timestamptz not null default now();
update public.workspaces w set last_used_at = greatest(w.created_at,
  (select max(s.created_at) from accounts.sessions s join public.workspace_members m on m.user_id = s.user_id where m.workspace_id = w.id));
grant select (last_used_at) on public.workspaces to authenticated;

-- 跨月才做完的呼叫，用量紀錄也算在開始的那個月，和 ai_budget 一致；其他內容和原本的版本相同。
create or replace function public.finish_ai_call(p_month date, p_reserved bigint, p_actual bigint, p_warn bigint, p_log jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workspace uuid;
  v_channel uuid;
begin
  update public.ai_budget
  set spent_microusd = greatest(0, spent_microusd - p_reserved + p_actual)
  where month = p_month;

  if p_log is not null then
    -- 等待 AI 的時候工作區或社群帳號可能剛好被刪除
    select w.id into v_workspace from public.workspaces w where w.id = (p_log ->> 'workspace_id')::uuid for key share;
    select c.id into v_channel from public.channels c where c.id = (p_log ->> 'channel_id')::uuid for key share;
    if v_workspace is not null then
      insert into public.ai_usage_log (workspace_id, channel_id, simulated, feature, model, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens, outcome, cost_microusd, created_at)
      values (
        v_workspace, v_channel, (p_log ->> 'simulated')::boolean, p_log ->> 'feature', p_log ->> 'model',
        (p_log ->> 'input_tokens')::int, (p_log ->> 'output_tokens')::int, (p_log ->> 'cache_write_tokens')::int, (p_log ->> 'cache_read_tokens')::int,
        p_log ->> 'outcome', p_actual,
        least(now(), (p_month + interval '1 month') at time zone 'Asia/Taipei' - interval '1 microsecond')
      );
    end if;
  end if;

  update public.ai_budget set warned_at = now()
  where month = p_month and warned_at is null and spent_microusd >= p_warn;
  return found;
end;
$$;

-- 設定進度：做過活動並上線、有粉絲留下聯絡方式、連結了真實帳號、在真實帳號開了留言自動回覆。
-- 以呼叫者身分執行，客戶只查得到自己的。
create function public.setup_steps(p_workspace uuid)
returns table (activity boolean, fan boolean, channel boolean, auto_reply boolean)
language sql
stable
rows 1
set search_path = ''
as $$
  select
    exists (select 1 from public.activity_pages a where a.workspace_id = p_workspace and a.status <> 'draft'),
    exists (select 1 from public.people p where p.workspace_id = p_workspace),
    exists (select 1 from public.channels c where c.workspace_id = p_workspace and c.mode = 'live' and c.status = 'connected'),
    exists (
      select 1 from public.campaigns c join public.channels ch on ch.id = c.channel_id
      where c.workspace_id = p_workspace and c.status = 'active' and ch.mode = 'live'
    );
$$;

-- 一頁客戶，新的在前。p_query 比對名稱與擁有者信箱。
-- 關掉 jit：每次編譯要多花 0.2 秒以上，查詢本身只要幾毫秒。
-- 粉絲人數和客戶總覽頁一樣，只算驗證過、還能聯絡的。
create function public.platform_workspaces(p_since timestamptz, p_query text, p_limit int, p_offset int)
returns table (
  id uuid, name text, plan text, created_at timestamptz, suspended_at timestamptz, owners text[],
  activity boolean, fan boolean, channel boolean, auto_reply boolean,
  last_used timestamptz, fans int, new_fans int, open_pages int,
  entries int, triggers int, emails int, ai_replies int, ai_microusd bigint, total bigint
)
language sql
stable
security definer
rows 30
set search_path = ''
set jit = off
as $$
  with page as (
    select w.*, count(*) over () as total
    from public.workspaces w
    where coalesce(p_query, '') = '' or position(lower(p_query) in lower(w.name)) > 0
      or exists (select 1 from public.workspace_owner_emails(w.id) e where position(lower(p_query) in lower(e)) > 0)
    order by w.created_at desc, w.id
    limit p_limit offset p_offset
  )
  select w.id, w.name, w.plan, w.created_at, w.suspended_at, array(select e from public.workspace_owner_emails(w.id) e order by e),
    s.activity, s.fan, s.channel, s.auto_reply,
    w.last_used_at,
    coalesce(f.total, 0)::int, coalesce(f.fresh, 0)::int,
    (select count(*)::int from public.activity_pages a where a.workspace_id = w.id and a.status = 'live' and (a.ends_at is null or a.ends_at > now())),
    coalesce(u.entries, 0)::int, coalesce(u.triggers, 0)::int, public.monthly_emails(w.id, p_since)::int, coalesce(u.ai, 0)::int,
    (select coalesce(sum(l.cost_microusd), 0)::bigint from public.ai_usage_log l where l.workspace_id = w.id and l.created_at >= p_since),
    w.total
  from page w
  cross join lateral public.setup_steps(w.id) s
  cross join lateral (
    select count(*) as total, count(*) filter (where p.first_reachable_at >= p_since) as fresh
    from public.people p
    where p.workspace_id = w.id and exists (
      select 1 from public.contact_points cp where cp.person_id = p.id and cp.verified_at is not null and cp.opted_out_at is null
    )
  ) f
  cross join lateral (
    select sum(c.count) filter (where c.kind = 'entry') as entries, sum(c.count) filter (where c.kind = 'trigger_live') as triggers,
      sum(c.count) filter (where c.kind = 'ai_live') as ai
    from public.usage_counters c
    where c.workspace_id = w.id and c.month = (p_since at time zone 'Asia/Taipei')::date
  ) u
  order by w.created_at desc, w.id;
$$;

-- 全平台合計。active_week：7 天內打開過後台的。ai_microusd 是這個月的 AI 費用，和每月上限比的是同一個數字。
create function public.platform_summary(p_since timestamptz)
returns table (workspaces int, new_week int, active_week int, new_fans int, ai_microusd bigint)
language sql
stable
security definer
rows 1
set search_path = ''
set jit = off
as $$
  select
    (select count(*)::int from public.workspaces),
    (select count(*)::int from public.workspaces w where w.created_at >= now() - interval '7 days'),
    (select count(*)::int from public.workspaces w where w.last_used_at >= now() - interval '7 days'),
    (select count(*)::int from public.people p where p.first_reachable_at >= p_since and exists (
      select 1 from public.contact_points cp where cp.person_id = p.id and cp.verified_at is not null and cp.opted_out_at is null
    )),
    coalesce((select b.spent_microusd from public.ai_budget b where b.month = (p_since at time zone 'Asia/Taipei')::date), 0);
$$;

revoke execute on function public.setup_steps(uuid), public.platform_workspaces(timestamptz, text, int, int), public.platform_summary(timestamptz)
  from public, anonymous, authenticated;
grant execute on function public.setup_steps(uuid) to authenticated, service_role;
grant execute on function public.platform_workspaces(timestamptz, text, int, int), public.platform_summary(timestamptz) to service_role;
