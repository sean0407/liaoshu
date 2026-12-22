-- 移除社群帳號時，還沒處理的原始事件一起刪掉：
-- 同一個帳號之後被別的工作區連結時，舊的私訊內容不會跑進別人的收件匣。
create function public.drop_channel_events()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.webhook_events e
  where e.platform = old.platform and e.channel_external_id = old.external_id;
  return null;
end;
$$;
revoke execute on function public.drop_channel_events() from public, anonymous, authenticated;
create trigger channels_drop_events after delete on public.channels
  for each row execute function public.drop_channel_events();

-- LINE 的回覆代碼用完就沒用了，不留在對話紀錄裡。
create function public.drop_reply_token()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.payload := new.payload - 'reply';
  return new;
end;
$$;
revoke execute on function public.drop_reply_token() from public, anonymous, authenticated;
create trigger messages_drop_reply_token before update of status on public.messages
  for each row when (new.status in ('sent', 'simulated', 'failed') and new.payload ? 'reply')
  execute function public.drop_reply_token();
update public.messages set payload = payload - 'reply' where payload ? 'reply' and status in ('sent', 'simulated', 'failed');
