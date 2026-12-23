-- 活動頁要不要出現在 Google 等搜尋結果，由商家自己打開，預設關閉。
-- 前一版程式不認得這個欄位，照樣能跑。
--
-- 回滾：alter table public.activity_pages drop column search_listed;

alter table public.activity_pages add column search_listed boolean not null default false;
grant update (search_listed) on public.activity_pages to authenticated;
-- 活動的網站地圖只找打開收錄的，數量很少
create index activity_pages_search_idx on public.activity_pages (updated_at desc) where search_listed and status = 'live';
