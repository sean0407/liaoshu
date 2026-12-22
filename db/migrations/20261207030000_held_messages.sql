-- 第三輪交叉審查後的補強：
-- 1. 訊息新增「held」（保留中）狀態：事件處理到一半排出的訊息先保留，整個事件處理成功才放行送出。
--    處理中途失敗或要重來時直接刪掉，不會在撤回前被別的處理程序先送出去。
-- 2. 留言觸發紀錄記下「完成時間」：處理到一半中斷（例如逾時）的觸發，重試時可以接手完成，不會被當成「已觸發過」而漏掉回覆。
-- 3. 建立工作區時鎖住同一位使用者，同時送出兩次也只會建立一個。

alter table public.messages drop constraint messages_status_check;
alter table public.messages add constraint messages_status_check
  check (status in ('held', 'received', 'queued', 'sending', 'sent', 'simulated', 'failed'));

alter table public.campaign_hits add column completed_at timestamptz;
alter table public.campaign_hits add column usage_charged boolean not null default false;
-- 既有的觸發紀錄都已處理完。
update public.campaign_hits set completed_at = created_at where completed_at is null;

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
  -- 同一位使用者的建立請求排隊進行，下面的檢查才不會被同時進來的請求繞過。
  perform pg_advisory_xact_lock(hashtextextended('create_workspace:' || v_user::text, 0));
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
