-- 資料保存與刪除的補強：
-- 1. Webhook 事件記下傳訊者 ID，刪除帳號或顧客時可以一起刪掉對應的原始事件（內含留言與私訊全文）。
-- 2. 授權紀錄改成獨立的表：同一個帳號被不同人重新授權時，每位授權者的紀錄都保留，
--    任何一位要求刪除資料都找得到；並記下授權時間，只刪除請求當時已經存在的授權。

alter table public.webhook_events add column from_id text;
update public.webhook_events set from_id = payload ->> 'fromId' where from_id is null;
create index webhook_events_sender_idx on public.webhook_events (platform, channel_external_id, from_id);
create index webhook_events_created_idx on public.webhook_events (created_at);

create table public.channel_grants (
  channel_id uuid not null references public.channels (id) on delete cascade,
  -- 授權者在這個 App 的 Facebook 專屬 ID
  fb_user_id text not null,
  granted_at timestamptz not null default now(),
  primary key (channel_id, fb_user_id)
);
create index channel_grants_user_idx on public.channel_grants (fb_user_id);
alter table public.channel_grants enable row level security;
revoke all on public.channel_grants from anonymous, authenticated;

insert into public.channel_grants (channel_id, fb_user_id, granted_at)
select s.channel_id, s.granted_by, s.updated_at
from public.channel_secrets s
where s.granted_by is not null
on conflict do nothing;

drop index if exists public.channel_secrets_granted_by_idx;
alter table public.channel_secrets drop column granted_by;

create index usage_events_month_idx on public.usage_events (month);
