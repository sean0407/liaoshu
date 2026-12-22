-- 全平台的 AI 費用總閘。每次呼叫前先用「最壞情況的費用」佔住額度，做完再換成實際費用，
-- 所以同時進來再多請求，也不會超過上限。金額單位是百萬分之一美元。

create table public.ai_budget (
  month date primary key,
  spent_microusd bigint not null default 0 check (spent_microusd >= 0),
  -- 已經寄過「快用完」的通知
  warned_at timestamptz
);
alter table public.ai_budget enable row level security;
revoke all on public.ai_budget from anonymous, authenticated;

-- 用途與實際費用。page：一句話做活動；rewrite：改一段文字。timeout：等不到結果，費用以最壞情況計。
alter table public.ai_usage_log add column feature text not null default 'reply' check (feature in ('reply', 'page', 'rewrite'));
alter table public.ai_usage_log add column cost_microusd bigint not null default 0 check (cost_microusd >= 0);
alter table public.ai_usage_log drop constraint ai_usage_log_outcome_check;
alter table public.ai_usage_log add constraint ai_usage_log_outcome_check check (outcome in ('reply', 'handoff', 'empty', 'ok', 'timeout'));

alter table public.usage_counters drop constraint usage_counters_kind_check;
alter table public.usage_counters add constraint usage_counters_kind_check
  check (kind in ('trigger_live', 'ai_live', 'ai_simulated', 'page_ai', 'rewrite_ai'));

create function public.reserve_ai_budget(p_month date, p_amount bigint, p_limit bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_amount < 0 or p_amount > p_limit then
    return false;
  end if;
  insert into public.ai_budget as b (month, spent_microusd)
  values (p_month, p_amount)
  on conflict (month) do update
    set spent_microusd = b.spent_microusd + p_amount
    where b.spent_microusd + p_amount <= p_limit;
  return found;
end;
$$;

-- 把佔住的額度換成實際費用，並記下這次呼叫（p_log 是 null 就不記，例如服務沒有回應、不會收費）。
-- 回傳 true 代表這次剛好跨過提醒線，呼叫的人要負責通知；同一個月只會有一次。
create function public.finish_ai_call(p_month date, p_reserved bigint, p_actual bigint, p_warn bigint, p_log jsonb)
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
      insert into public.ai_usage_log (workspace_id, channel_id, simulated, feature, model, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens, outcome, cost_microusd)
      values (
        v_workspace, v_channel, (p_log ->> 'simulated')::boolean, p_log ->> 'feature', p_log ->> 'model',
        (p_log ->> 'input_tokens')::int, (p_log ->> 'output_tokens')::int, (p_log ->> 'cache_write_tokens')::int, (p_log ->> 'cache_read_tokens')::int,
        p_log ->> 'outcome', p_actual
      );
    end if;
  end if;

  update public.ai_budget set warned_at = now()
  where month = p_month and warned_at is null and spent_microusd >= p_warn;
  return found;
end;
$$;

-- 通知平台管理員用。登入資料不開放給網站直接查，只能經過這個函式拿到管理員的信箱。
create function public.platform_admin_emails()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select u.email from accounts.users u join public.platform_admins a on a.user_id = u.id where u.verified_at is not null;
$$;

revoke execute on function public.reserve_ai_budget(date, bigint, bigint) from public, anonymous, authenticated;
revoke execute on function public.finish_ai_call(date, bigint, bigint, bigint, jsonb) from public, anonymous, authenticated;
revoke execute on function public.platform_admin_emails() from public, anonymous, authenticated;
grant execute on function public.reserve_ai_budget(date, bigint, bigint) to service_role;
grant execute on function public.finish_ai_call(date, bigint, bigint, bigint, jsonb) to service_role;
grant execute on function public.platform_admin_emails() to service_role;
