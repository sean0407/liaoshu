-- 第二輪交叉審查後的補強：
-- 1. 顧客的流程狀態加上版本號，同一位顧客的兩則訊息同時進來時不會互相覆蓋。
-- 2. 訊息記下「開始送出」的時間，用來判斷送到一半中斷的訊息。
-- 3. 啟用活動時，「檢查方案上限」與「改成啟用」在同一個交易裡完成。

alter table public.contacts add column flow_version int not null default 0;

alter table public.messages add column sending_at timestamptz;

-- 啟用活動：鎖住工作區後再數啟用中的活動，同時送出的兩個請求不會一起超過上限。
-- 回傳 true 代表已啟用；false 代表已達上限。p_limit 為 null 代表不限。
create or replace function public.activate_campaign(p_workspace uuid, p_campaign uuid, p_limit int)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_active int;
begin
  perform 1 from public.workspaces w where w.id = p_workspace for update;
  if not found then
    return false;
  end if;
  select count(*) into v_active
  from public.campaigns c
  where c.workspace_id = p_workspace and c.status = 'active' and c.id <> p_campaign;
  if p_limit is not null and v_active >= p_limit then
    return false;
  end if;
  update public.campaigns c
  set status = 'active'
  where c.id = p_campaign and c.workspace_id = p_workspace;
  return found;
end;
$$;

revoke execute on function public.activate_campaign(uuid, uuid, int) from public, anonymous, authenticated;
grant execute on function public.activate_campaign(uuid, uuid, int) to service_role;
