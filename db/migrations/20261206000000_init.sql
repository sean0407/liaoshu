-- 留言自動回覆平台：初始資料結構
-- 原則：
--   1. 每一列業務資料都帶 workspace_id，用 RLS 依工作區成員資格隔離。
--   2. 跨表關聯一律用 (workspace_id, id) 複合外鍵，避免把別人工作區的帳號或流程掛到自己的活動上。
--   3. 存取權杖與 Webhook 原始事件只給 service_role，登入使用者讀不到。


-- ───────────────────────── 工作區與成員 ─────────────────────────

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  plan text not null default 'free' check (plan in ('free', 'starter', 'pro', 'business')),
  created_by uuid not null references accounts.users (id),
  created_at timestamptz not null default now()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references accounts.users (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index workspace_members_user_idx on public.workspace_members (user_id);

-- 平台管理員（你自己）：可在 /admin 看所有工作區、調整方案。
create table public.platform_admins (
  user_id uuid primary key references accounts.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- ───────────────────────── 社群帳號 ─────────────────────────

create table public.channels (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  platform text not null check (platform in ('instagram', 'facebook')),
  -- live：透過 Meta 授權連結的真實帳號；simulated：測試用的模擬帳號，不會打 Meta API。
  mode text not null default 'live' check (mode in ('live', 'simulated')),
  -- Instagram 專業帳號 ID 或 Facebook 粉專 ID；Webhook 用它找到對應帳號。
  external_id text not null,
  name text not null check (char_length(name) between 1 and 120),
  username text,
  avatar_url text,
  status text not null default 'connected' check (status in ('connected', 'disconnected', 'error')),
  status_detail text,
  -- 私訊 AI 回覆設定
  ai_enabled boolean not null default false,
  ai_persona text not null default '' check (char_length(ai_persona) <= 2000),
  ai_knowledge text not null default '' check (char_length(ai_knowledge) <= 20000),
  ai_handoff_keywords text[] not null default '{}',
  created_at timestamptz not null default now(),
  -- 同一個真實帳號只能連到一個工作區，避免兩邊同時回覆。
  unique (platform, external_id),
  unique (workspace_id, id)
);
create index channels_workspace_idx on public.channels (workspace_id);

-- 存取權杖：應用程式先加密再寫入；只有 service_role 能讀寫。
create table public.channel_secrets (
  channel_id uuid primary key references public.channels (id) on delete cascade,
  access_token_enc text not null,
  token_expires_at timestamptz,
  -- 連結時取得的附帶資訊，例如 Instagram 帳號所屬的粉專 ID。
  meta jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- ───────────────────────── 私訊流程 ─────────────────────────

create table public.flows (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  -- { "start": "節點 id", "nodes": [ ... ] }，格式見 src/lib/flow/types.ts
  definition jsonb not null default '{"start": null, "nodes": []}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  check (pg_column_size(definition) < 200000)
);
create index flows_workspace_idx on public.flows (workspace_id);

-- ───────────────────────── 留言自動回覆活動 ─────────────────────────

create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  channel_id uuid not null,
  name text not null check (char_length(name) between 1 and 120),
  status text not null default 'draft' check (status in ('draft', 'active', 'paused')),
  post_scope text not null default 'all' check (post_scope in ('all', 'specific')),
  post_ids text[] not null default '{}',
  match_mode text not null default 'contains_any'
    check (match_mode in ('any', 'contains_any', 'contains_all', 'exact')),
  keywords text[] not null default '{}',
  exclude_keywords text[] not null default '{}',
  min_mentions int not null default 0 check (min_mentions between 0 and 5),
  public_reply_enabled boolean not null default true,
  public_replies text[] not null default '{}',
  flow_id uuid,
  once_per_user boolean not null default true,
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, channel_id) references public.channels (workspace_id, id) on delete cascade,
  foreign key (workspace_id, flow_id) references public.flows (workspace_id, id),
  check (ends_at is null or starts_at is null or ends_at > starts_at),
  check (cardinality(post_ids) <= 100),
  check (cardinality(keywords) <= 50),
  check (cardinality(exclude_keywords) <= 50),
  check (cardinality(public_replies) <= 10)
);
create index campaigns_channel_active_idx on public.campaigns (channel_id) where status = 'active';
create index campaigns_workspace_idx on public.campaigns (workspace_id);

-- ───────────────────────── 私訊關鍵字規則 ─────────────────────────

create table public.dm_rules (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  channel_id uuid not null,
  name text not null check (char_length(name) between 1 and 120),
  status text not null default 'active' check (status in ('active', 'paused')),
  match_mode text not null default 'contains_any' check (match_mode in ('contains_any', 'exact')),
  keywords text[] not null default '{}',
  flow_id uuid not null,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, channel_id) references public.channels (workspace_id, id) on delete cascade,
  foreign key (workspace_id, flow_id) references public.flows (workspace_id, id),
  check (cardinality(keywords) between 1 and 50)
);
create index dm_rules_channel_idx on public.dm_rules (channel_id) where status = 'active';

-- ───────────────────────── 顧客名單 ─────────────────────────

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  channel_id uuid not null,
  -- Instagram-scoped ID 或 Page-scoped ID
  external_user_id text not null,
  username text,
  display_name text,
  email text,
  phone text,
  tags text[] not null default '{}',
  fields jsonb not null default '{}'::jsonb,
  is_follower boolean,
  needs_human boolean not null default false,
  -- 進行中的流程狀態：{ flow_id, node_id, awaiting, attempts, started_at }
  flow_state jsonb,
  -- 最後一次對方主動傳訊的時間，用來判斷 24 小時訊息窗口。
  last_inbound_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (channel_id, external_user_id),
  unique (workspace_id, id),
  foreign key (workspace_id, channel_id) references public.channels (workspace_id, id) on delete cascade
);
create index contacts_workspace_idx on public.contacts (workspace_id, updated_at desc);
create index contacts_tags_idx on public.contacts using gin (tags);

-- ───────────────────────── 訊息紀錄（同時是發送佇列） ─────────────────────────

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  channel_id uuid not null,
  contact_id uuid not null,
  direction text not null check (direction in ('in', 'out')),
  kind text not null check (kind in ('comment', 'public_reply', 'private_reply', 'dm', 'postback')),
  body text not null default '',
  -- 按鈕、快速回覆、貼文與留言 ID 等
  payload jsonb not null default '{}'::jsonb,
  source text not null default 'user'
    check (source in ('user', 'campaign', 'flow', 'ai', 'agent', 'system')),
  campaign_id uuid references public.campaigns (id) on delete set null,
  status text not null default 'received'
    check (status in ('received', 'queued', 'sending', 'sent', 'simulated', 'failed')),
  attempts int not null default 0,
  error text,
  external_id text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  foreign key (workspace_id, channel_id) references public.channels (workspace_id, id) on delete cascade,
  foreign key (workspace_id, contact_id) references public.contacts (workspace_id, id) on delete cascade
);
create index messages_contact_idx on public.messages (contact_id, created_at);
create index messages_workspace_idx on public.messages (workspace_id, created_at desc);
create index messages_queue_idx on public.messages (created_at) where status in ('queued', 'sending');

-- ───────────────────────── 活動觸發紀錄 ─────────────────────────

create table public.campaign_hits (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  campaign_id uuid not null,
  contact_id uuid not null,
  post_id text,
  comment_id text not null,
  -- 「每人每篇只觸發一次」時是 campaign:contact:post，否則是 campaign:comment。
  -- 靠唯一鍵在資料庫層擋掉同時進來的重複留言。
  dedupe_key text not null unique,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, campaign_id) references public.campaigns (workspace_id, id) on delete cascade,
  foreign key (workspace_id, contact_id) references public.contacts (workspace_id, id) on delete cascade
);
create index campaign_hits_campaign_idx on public.campaign_hits (campaign_id, created_at desc);
create index campaign_hits_workspace_month_idx on public.campaign_hits (workspace_id, created_at desc);

-- ───────────────────────── Webhook 事件（只給 service_role） ─────────────────────────

create table public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  -- 由平台與留言／訊息 ID 組成，Meta 重送同一事件時不會重複處理。
  dedupe_key text not null unique,
  platform text not null check (platform in ('instagram', 'facebook')),
  channel_external_id text not null,
  kind text not null check (kind in ('comment', 'message', 'postback')),
  payload jsonb not null,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'processed', 'ignored', 'failed')),
  attempts int not null default 0,
  error text,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);
create index webhook_events_pending_idx on public.webhook_events (created_at)
  where status in ('pending', 'failed', 'processing');

-- ───────────────────────── 輔助函式 ─────────────────────────

create or replace function public.is_member(ws uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = ws and m.user_id = (select auth.uid())
  );
$$;

create or replace function public.is_workspace_admin(ws uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = ws and m.user_id = (select auth.uid()) and m.role in ('owner', 'admin')
  );
$$;

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.platform_admins a where a.user_id = (select auth.uid()));
$$;

-- 註冊後建立自己的工作區。每個帳號最多建立 3 個，避免被濫用。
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
  if (select count(*) from public.workspaces w where w.created_by = v_user) >= 3 then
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

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger flows_touch before update on public.flows
  for each row execute function public.touch_updated_at();
create trigger campaigns_touch before update on public.campaigns
  for each row execute function public.touch_updated_at();
create trigger contacts_touch before update on public.contacts
  for each row execute function public.touch_updated_at();

-- 佇列領取：一次只讓一個處理程序拿到同一筆事件。
create or replace function public.claim_webhook_event(p_id uuid)
returns setof public.webhook_events
language sql
security definer
set search_path = ''
as $$
  update public.webhook_events e
  set status = 'processing', attempts = e.attempts + 1
  where e.id = p_id
    and (
      e.status in ('pending', 'failed')
      -- 處理到一半就中斷的事件，5 分鐘後可以重新領取。
      or (e.status = 'processing' and e.created_at < now() - interval '5 minutes')
    )
    and e.attempts < 5
  returning e.*;
$$;

-- ───────────────────────── 權限 ─────────────────────────

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.platform_admins enable row level security;
alter table public.channels enable row level security;
alter table public.channel_secrets enable row level security;
alter table public.flows enable row level security;
alter table public.campaigns enable row level security;
alter table public.dm_rules enable row level security;
alter table public.contacts enable row level security;
alter table public.messages enable row level security;
alter table public.campaign_hits enable row level security;
alter table public.webhook_events enable row level security;

-- 只給 service_role 的資料表：連表層權限也收回。
revoke all on public.channel_secrets from anonymous, authenticated;
revoke all on public.webhook_events from anonymous, authenticated;
revoke all on public.platform_admins from anonymous, authenticated;
revoke all on all tables in schema public from anonymous;

revoke execute on function public.claim_webhook_event(uuid) from public, anonymous, authenticated;
grant execute on function public.claim_webhook_event(uuid) to service_role;
revoke execute on function public.create_workspace(text) from public, anonymous;
grant execute on function public.create_workspace(text) to authenticated;
revoke execute on function public.is_member(uuid) from public, anonymous;
revoke execute on function public.is_workspace_admin(uuid) from public, anonymous;
revoke execute on function public.is_platform_admin() from public, anonymous;
grant execute on function public.is_member(uuid) to authenticated;
grant execute on function public.is_workspace_admin(uuid) to authenticated;
grant execute on function public.is_platform_admin() to authenticated;

-- 工作區：成員可讀；名稱只有管理者可改；方案（plan）不開放客戶端修改。
create policy workspaces_select on public.workspaces
  for select to authenticated using (public.is_member(id));
revoke insert, update, delete on public.workspaces from authenticated;
grant update (name) on public.workspaces to authenticated;
create policy workspaces_update on public.workspaces
  for update to authenticated
  using (public.is_workspace_admin(id)) with check (public.is_workspace_admin(id));

-- 成員名單：成員可讀，異動只走 service_role。
create policy workspace_members_select on public.workspace_members
  for select to authenticated using (public.is_member(workspace_id));
revoke insert, update, delete on public.workspace_members from authenticated;

-- 社群帳號：成員可讀、可改設定；新增與刪除走伺服器（要檢查方案上限並處理權杖）。
create policy channels_select on public.channels
  for select to authenticated using (public.is_member(workspace_id));
revoke insert, update, delete on public.channels from authenticated;
grant update (name, ai_enabled, ai_persona, ai_knowledge, ai_handoff_keywords)
  on public.channels to authenticated;
create policy channels_update on public.channels
  for update to authenticated
  using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));

-- 一般業務資料：工作區成員可完整存取自己工作區的資料。
create policy flows_all on public.flows
  for all to authenticated
  using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));

-- 活動：成員可新增、修改內容與刪除；但「狀態」不開放客戶端直接寫，
-- 啟用與暫停一律走伺服器（要檢查方案的啟用活動數上限），新增時固定是草稿。
create policy campaigns_all on public.campaigns
  for all to authenticated
  using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));
revoke insert, update on public.campaigns from authenticated;
grant insert (workspace_id, channel_id, name, post_scope, post_ids, match_mode, keywords, exclude_keywords,
              min_mentions, public_reply_enabled, public_replies, flow_id, once_per_user, starts_at, ends_at)
  on public.campaigns to authenticated;
grant update (channel_id, name, post_scope, post_ids, match_mode, keywords, exclude_keywords,
              min_mentions, public_reply_enabled, public_replies, flow_id, once_per_user, starts_at, ends_at)
  on public.campaigns to authenticated;

create policy dm_rules_all on public.dm_rules
  for all to authenticated
  using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));

create policy contacts_select on public.contacts
  for select to authenticated using (public.is_member(workspace_id));
revoke insert, delete on public.contacts from authenticated;
revoke update on public.contacts from authenticated;
grant update (email, phone, tags, needs_human, display_name) on public.contacts to authenticated;
create policy contacts_update on public.contacts
  for update to authenticated
  using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));

-- 訊息與觸發紀錄：成員唯讀；寫入只由伺服器的處理流程負責。
create policy messages_select on public.messages
  for select to authenticated using (public.is_member(workspace_id));
revoke insert, update, delete on public.messages from authenticated;

create policy campaign_hits_select on public.campaign_hits
  for select to authenticated using (public.is_member(workspace_id));
revoke insert, update, delete on public.campaign_hits from authenticated;
