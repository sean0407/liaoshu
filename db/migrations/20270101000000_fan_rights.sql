-- 粉絲自己查看、更正、停止聯絡與刪除資料。
-- 身分只有兩種證明方式：從自己的信箱打開連結（p_email_key），或從自己的對話拿到連結（p_contact）。
-- 信箱證明的人看得到每個商家存了什麼；對話證明的人只看得到那一個商家。
--
-- 回滾：drop function public.fan_data(text, uuid), public.fan_stop(uuid, text, uuid), public.fan_rename(uuid, text, uuid, text),
--   public.fan_erase(uuid, text, uuid), public.fan_subjects(text, uuid);

create index page_entries_email_key_idx on public.page_entries (email_key) where email_key is not null;

create function public.fan_subjects(p_email_key text, p_contact uuid)
returns table (workspace_id uuid, person_id uuid, contact_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select cp.workspace_id, cp.person_id, null::uuid
  from public.contact_points cp
  where cp.kind = 'email' and cp.value_key = p_email_key
  union
  -- 填過信箱、還沒按確認的
  select e.workspace_id, null::uuid, null::uuid
  from public.page_entries e
  where e.email_key = p_email_key and e.confirmed_at is null
    and not exists (select 1 from public.contact_points cp where cp.workspace_id = e.workspace_id and cp.kind = 'email' and cp.value_key = p_email_key)
  union
  select c.workspace_id, c.person_id, c.id
  from public.contacts c
  where c.id = p_contact;
$$;

create function public.fan_data(p_email_key text, p_contact uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'workspace', s.workspace_id,
    'organizer', w.name,
    'person', s.person_id is not null,
    'name', p.display_name,
    'tags', coalesce(to_jsonb(p.tags), '[]'::jsonb),
    'points', (
      select coalesce(jsonb_agg(jsonb_build_object('kind', cp.kind, 'value', case when cp.kind = 'email' then cp.value end, 'stopped', cp.opted_out_at is not null) order by cp.created_at), '[]'::jsonb)
      from public.contact_points cp where cp.workspace_id = s.workspace_id and cp.person_id = s.person_id
    ),
    'accounts', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'platform', ch.platform, 'name', coalesce('@' || nullif(c.username, ''), nullif(c.display_name, '')),
        'email', c.email, 'phone', c.phone, 'tags', to_jsonb(c.tags), 'fields', c.fields,
        'messages', (select count(*) from public.messages m where m.contact_id = c.id)
      ) order by c.created_at), '[]'::jsonb)
      from public.contacts c join public.channels ch on ch.id = c.channel_id
      where c.workspace_id = s.workspace_id and (c.person_id = s.person_id or c.id = s.contact_id)
    ),
    'entries', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'title', a.title, 'at', e.created_at, 'confirmed', e.confirmed_at is not null, 'answers', e.answers,
        'consent', concat_ws(E'\n', e.consent_text, e.line_consent_text)
      ) order by e.created_at desc), '[]'::jsonb)
      from public.page_entries e join public.activity_pages a on a.id = e.page_id
      where e.workspace_id = s.workspace_id and (e.person_id = s.person_id or e.email_key = p_email_key)
    ),
    'messages', (
      select coalesce(jsonb_agg(jsonb_build_object('at', m.created_at, 'mine', m.direction = 'in', 'body', m.body) order by m.created_at), '[]'::jsonb)
      from (
        select m.created_at, m.direction, m.body
        from public.messages m join public.contacts c on c.id = m.contact_id
        where c.workspace_id = s.workspace_id and (c.person_id = s.person_id or c.id = s.contact_id)
          and (m.direction = 'in' or m.status = 'sent')
        order by m.created_at desc
        limit 200
      ) m
    )
  ) order by w.name), '[]'::jsonb)
  from public.fan_subjects(p_email_key, p_contact) s
  join public.workspaces w on w.id = s.workspace_id
  left join public.people p on p.id = s.person_id;
$$;

-- 不要再聯絡：這個商家手上的每一種聯絡方式都停止
create function public.fan_stop(p_workspace uuid, p_email_key text, p_contact uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.contact_points cp
  set opted_out_at = now(), stop_reason = 'unsubscribed'
  from public.fan_subjects(p_email_key, p_contact) s
  where s.workspace_id = p_workspace and cp.workspace_id = p_workspace and cp.person_id = s.person_id and cp.opted_out_at is null;
  return found;
end;
$$;

create function public.fan_rename(p_workspace uuid, p_email_key text, p_contact uuid, p_name text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.people p
  set display_name = nullif(btrim(left(p_name, 80)), '')
  from public.fan_subjects(p_email_key, p_contact) s
  where s.workspace_id = p_workspace and p.workspace_id = p_workspace and p.id = s.person_id;
  return found;
end;
$$;

-- 刪除這個人在一個商家的全部資料，包括連在一起的社群對話。
-- 回傳 'deleted'、'not_found' 或 'busy'（有訊息正在送出或處理，稍後再試）。
create function public.fan_erase(p_workspace uuid, p_email_key text, p_contact uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_person uuid;
  v_now uuid;
  v_found boolean;
  v_contacts uuid[];
  v_keys text[];
  v_emails text[];
begin
  select true, s.person_id into v_found, v_person
  from public.fan_subjects(p_email_key, p_contact) s where s.workspace_id = p_workspace limit 1;
  if v_found is null then
    return 'not_found';
  end if;

  select array_agg(distinct k order by k) into v_keys
  from (
    select cp.value_key k from public.contact_points cp where cp.workspace_id = p_workspace and cp.person_id = v_person and cp.kind = 'email'
    union select p_email_key where p_email_key is not null
  ) keys;
  -- 鎖的順序和確認參加、刪除粉絲相同：信箱、對話、粉絲。
  -- 從對話來的人可能正在用信箱確認活動，那個信箱也要一起排隊。
  perform pg_advisory_xact_lock(hashtextextended('person:' || p_workspace || ':email:' || k, 0))
  from (
    select k from unnest(v_keys) k
    union select e.email_key from public.page_entries e where e.workspace_id = p_workspace and e.contact_id = p_contact and e.email_key is not null
    order by 1
  ) keys;
  select coalesce(array_agg(locked.id), '{}') into v_contacts
  from (
    select c.id from public.contacts c
    where c.workspace_id = p_workspace and (c.person_id = v_person or c.id = p_contact)
    order by c.id for update
  ) locked;
  -- 排隊的時候剛好確認完成或合併：換了人就請他再按一次，才不會漏刪。
  select s.person_id into v_now
  from public.fan_subjects(p_email_key, p_contact) s where s.workspace_id = p_workspace limit 1;
  if v_now is distinct from v_person then
    return 'busy';
  end if;
  if v_person is not null then
    perform 1 from public.people p where p.id = v_person for update;
  end if;

  if exists (select 1 from public.messages m where m.contact_id = any(v_contacts) and m.status = 'sending') then
    return 'busy';
  end if;
  perform 1
  from public.webhook_events e
  join public.contacts c on c.id = any(v_contacts) and c.external_user_id = e.from_id
  join public.channels ch on ch.id = c.channel_id and ch.platform = e.platform and ch.external_id = e.channel_external_id
  for update of e;
  if exists (
    select 1 from public.webhook_events e
    join public.contacts c on c.id = any(v_contacts) and c.external_user_id = e.from_id
    join public.channels ch on ch.id = c.channel_id and ch.platform = e.platform and ch.external_id = e.channel_external_id
    where e.status = 'processing' and coalesce(e.claimed_at, e.created_at) > now() - interval '5 minutes'
  ) then
    return 'busy';
  end if;

  select array_agg(lower(cp.value)) into v_emails
  from public.contact_points cp where cp.workspace_id = p_workspace and cp.kind = 'email' and cp.value_key = any(v_keys);

  -- 只留下事件代號，平台重送舊事件時才認得出來，不會把這個人又建回來
  update public.webhook_events e
  set payload = '{}', from_id = null, error = null, status = 'ignored'
  from public.contacts c join public.channels ch on ch.id = c.channel_id
  where c.id = any(v_contacts) and e.platform = ch.platform and e.channel_external_id = ch.external_id and e.from_id = c.external_user_id;
  delete from public.page_entries e
  where e.workspace_id = p_workspace
    and (e.person_id = v_person or e.email_key = any(v_keys) or e.contact_id = any(v_contacts) or e.line_contact_id = any(v_contacts));
  delete from public.contacts c where c.id = any(v_contacts);
  -- 在別的對話裡打過同一個信箱，但沒有證明是同一個人：只清掉信箱，不動對話
  update public.contacts c set email = null
  where c.workspace_id = p_workspace and (lower(c.email) = any(v_emails) or lower(c.email) = p_email_key);
  delete from public.people p where p.id = v_person;
  return 'deleted';
exception when deadlock_detected then
  return 'busy';
end;
$$;

-- 商家刪除粉絲時也一樣留下事件代號，平台重送才不會把人建回來。其他和原本相同。
CREATE OR REPLACE FUNCTION public.delete_person(p_workspace uuid, p_person uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  update public.webhook_events e
  set payload = '{}', from_id = null, error = null, status = 'ignored'
  from public.contacts c join public.channels ch on ch.id = c.channel_id
  where c.workspace_id = p_workspace and c.person_id = p_person and ch.platform = 'line'
    and e.platform = 'line' and e.channel_external_id = ch.external_id and e.from_id = c.external_user_id;
  delete from public.contacts c
  using public.channels ch
  where c.workspace_id = p_workspace and c.person_id = p_person and ch.id = c.channel_id and ch.platform = 'line';
  delete from public.people p where p.id = p_person;
  return true;
end;
$function$;

revoke execute on function public.fan_subjects(text, uuid), public.fan_data(text, uuid), public.fan_stop(uuid, text, uuid),
  public.fan_rename(uuid, text, uuid, text), public.fan_erase(uuid, text, uuid) from public, anonymous, authenticated;
grant execute on function public.fan_subjects(text, uuid), public.fan_data(text, uuid), public.fan_stop(uuid, text, uuid),
  public.fan_rename(uuid, text, uuid, text), public.fan_erase(uuid, text, uuid) to service_role;
