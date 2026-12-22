-- AI 回覆的 token 用量紀錄：每呼叫一次模型記一筆，用來算實際成本、調整方案價格。
-- 只記數字，不記訊息內容或顧客資料，所以刪除顧客時不必處理；刪除社群帳號後紀錄保留（channel_id 變成 null），
-- 刪除工作區時一起刪除。只有伺服器能讀寫。

create table public.ai_usage_log (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  channel_id uuid references public.channels (id) on delete set null,
  simulated boolean not null,
  model text not null,
  input_tokens int not null check (input_tokens >= 0),
  output_tokens int not null check (output_tokens >= 0),
  cache_write_tokens int not null default 0 check (cache_write_tokens >= 0),
  cache_read_tokens int not null default 0 check (cache_read_tokens >= 0),
  -- reply：有回覆；handoff：回覆並轉真人；empty：模型沒有產生可用的回覆
  outcome text not null check (outcome in ('reply', 'handoff', 'empty')),
  created_at timestamptz not null default now()
);
create index ai_usage_log_created_idx on public.ai_usage_log (created_at);
create index ai_usage_log_workspace_idx on public.ai_usage_log (workspace_id, created_at);
create index ai_usage_log_channel_idx on public.ai_usage_log (channel_id);
alter table public.ai_usage_log enable row level security;
revoke all on public.ai_usage_log from anonymous, authenticated;

-- 平台後台用：某個時間點之後，依模型與真實／模擬帳號加總。
create or replace function public.ai_usage_summary(p_since timestamptz)
returns table (
  model text,
  simulated boolean,
  calls bigint,
  input_tokens bigint,
  output_tokens bigint,
  cache_write_tokens bigint,
  cache_read_tokens bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select l.model, l.simulated, count(*), sum(l.input_tokens), sum(l.output_tokens), sum(l.cache_write_tokens), sum(l.cache_read_tokens)
  from public.ai_usage_log l
  where l.created_at >= p_since
  group by l.model, l.simulated
  order by l.model, l.simulated;
$$;

revoke execute on function public.ai_usage_summary(timestamptz) from public, anonymous, authenticated;
grant execute on function public.ai_usage_summary(timestamptz) to service_role;
