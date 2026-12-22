-- Meta 資料刪除請求：
-- 1. 記下每個社群帳號是由哪一位 Facebook 使用者授權連結的（Meta 給的應用程式專屬 ID），
--    使用者在 Facebook 移除這個 App 並要求刪除資料時，才找得到要刪哪些帳號。
-- 2. 每次刪除請求留一筆紀錄，使用者可以用確認碼查詢處理狀態。

alter table public.channel_secrets add column granted_by text;
create index channel_secrets_granted_by_idx on public.channel_secrets (granted_by) where granted_by is not null;

create table public.data_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  -- 給使用者查詢用的確認碼，隨機產生，不含任何個人資料。
  code text not null unique,
  fb_user_id text not null,
  status text not null default 'received' check (status in ('received', 'completed')),
  channels_deleted int not null default 0,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

-- 只有伺服器能讀寫：客戶端完全碰不到。
alter table public.data_deletion_requests enable row level security;
revoke all on public.data_deletion_requests from anonymous, authenticated;
