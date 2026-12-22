-- 粉絲能傳訊來，就代表已經解除封鎖：漏掉「解除封鎖」通知時，用比較新的訊息恢復，不會一直當成封鎖。
create or replace function public.line_fan(p_contact uuid, p_friend boolean, p_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact public.contacts;
  v_person uuid;
  v_blocked boolean;
  v_back boolean;
begin
  select * into v_contact from public.contacts c where c.id = p_contact for update;
  if not found then
    return;
  end if;
  if p_friend is not null then
    if v_contact.friend_changed_at > p_at then
      return;
    end if;
    update public.contacts c set is_follower = p_friend, friend_changed_at = p_at where c.id = p_contact;
    v_contact.is_follower := p_friend;
  end if;
  v_back := p_friend is null and v_contact.is_follower is false and coalesce(v_contact.friend_changed_at < p_at, true);
  if v_back then
    -- 還不知道有沒有加好友，只確定沒有封鎖
    update public.contacts c set is_follower = null, friend_changed_at = p_at where c.id = p_contact;
    v_contact.is_follower := null;
  end if;
  v_blocked := v_contact.is_follower is false;
  v_person := v_contact.person_id;
  if v_person is null then
    -- 從來沒互動過就封鎖的人，不用登記。
    if v_blocked then
      return;
    end if;
    insert into public.people (workspace_id, source) values (v_contact.workspace_id, 'line') returning id into v_person;
    update public.contacts c set person_id = v_person where c.id = p_contact;
  end if;

  insert into public.contact_points (workspace_id, person_id, contact_id, kind, value, value_key, verified_at, opted_out_at)
  values (v_contact.workspace_id, v_person, p_contact, 'line', v_contact.external_user_id,
          v_contact.channel_id || ':' || v_contact.external_user_id, now(), case when v_blocked then now() end)
  on conflict (workspace_id, kind, value_key) do update
    set opted_out_at = case
      when p_friend or v_back then null
      when p_friend is false then coalesce(contact_points.opted_out_at, now())
      else contact_points.opted_out_at
    end;
  update public.people p
  set first_reachable_at = case when v_blocked then p.first_reachable_at else coalesce(p.first_reachable_at, now()) end,
      display_name = coalesce(p.display_name, left(nullif(v_contact.display_name, ''), 80))
  where p.id = v_person;
end;
$$;

-- 刪除粉絲時，他的 LINE 對話與還沒處理的訊息一起刪掉，不會留著可以認出他的資料。
create or replace function public.delete_person(p_workspace uuid, p_person uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('person:' || p_workspace || ':email:' || cp.value_key, 0))
  from (
    select c.value_key from public.contact_points c
    where c.workspace_id = p_workspace and c.person_id = p_person and c.kind = 'email'
    order by c.value_key
  ) cp;
  -- 和處理 LINE 訊息時的順序一樣：先鎖對話，再鎖粉絲。
  perform 1 from public.contacts c where c.workspace_id = p_workspace and c.person_id = p_person order by c.id for update;
  perform 1 from public.people p where p.id = p_person and p.workspace_id = p_workspace for update;
  if not found then
    return false;
  end if;
  delete from public.page_entries e
  using public.contact_points cp
  where cp.person_id = p_person and cp.kind = 'email'
    and e.workspace_id = p_workspace and e.email_key = cp.value_key;
  delete from public.webhook_events e
  using public.contacts c join public.channels ch on ch.id = c.channel_id
  where c.workspace_id = p_workspace and c.person_id = p_person and ch.platform = 'line'
    and e.platform = 'line' and e.channel_external_id = ch.external_id and e.from_id = c.external_user_id;
  delete from public.contacts c
  using public.channels ch
  where c.workspace_id = p_workspace and c.person_id = p_person and ch.id = c.channel_id and ch.platform = 'line';
  delete from public.people p where p.id = p_person;
  return true;
end;
$$;
