-- 送出時記下當時承諾的禮物。商家之後換成別的禮物，已經送出的粉絲仍拿到當初那一份。
-- 舊紀錄沒有這一欄的值，領取時用活動目前的內容。這一欄不開放給客戶端讀取。
--
-- 回滾：alter table public.page_entries drop column gift;

alter table public.page_entries add column gift jsonb;
