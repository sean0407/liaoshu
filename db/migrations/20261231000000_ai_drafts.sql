-- AI 有把握才自動回，其他先擬成草稿；商家確認過的回答留給下次用；一鍵暫停全部 AI；
-- 「等你回覆」的清單，以及有人在等時通知商家的手機與電腦。

-- 開了 AI 之後預設只擬草稿，商家自己打開才自動送出。
alter table public.channels add column ai_auto boolean not null default false;
grant update (ai_auto) on public.channels to authenticated;
alter table public.workspaces add column ai_paused boolean not null default false;
grant update (ai_paused) on public.workspaces to authenticated;

-- 這位顧客在等商家回覆。needs_human 是「自動回覆停下來」，回完一則之後仍然可以是 true；這裡是「還欠他一則回覆」。
alter table public.contacts
  add column waiting_since timestamptz,
  -- human：說要找真人或已轉真人；draft：有草稿等確認；message：自動回覆處理不了
  add column waiting_reason text check (waiting_reason in ('human', 'draft', 'message')),
  add column waiting_notified_at timestamptz,
  add constraint contacts_waiting_check check ((waiting_since is null) = (waiting_reason is null));
create index contacts_waiting_idx on public.contacts (workspace_id, waiting_since) where waiting_since is not null;
create index contacts_unnotified_idx on public.contacts (waiting_since) where waiting_since is not null and waiting_notified_at is null;
grant update (waiting_since, waiting_reason) on public.contacts to authenticated;
update public.contacts set waiting_since = coalesce(last_inbound_at, created_at), waiting_reason = 'human', waiting_notified_at = now() where needs_human;

-- 等商家確認的回覆，一位顧客最多一則；他又傳新訊息時換成新的（id 也換掉，舊的按了不會送出）。
create table public.ai_drafts (
  contact_id uuid primary key references public.contacts (id) on delete cascade,
  id uuid not null unique default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  channel_id uuid not null references public.channels (id) on delete cascade,
  -- 顧客那則訊息的平台 ID、內容與時間
  reply_to text not null,
  question text not null,
  asked_at timestamptz not null,
  body text not null check (char_length(body) between 1 and 300),
  -- mode：設定成都先擬草稿；sensitive：敏感題目；unsure：商家資料裡找不到；busy：真人正在處理這段對話
  reason text not null check (reason in ('mode', 'sensitive', 'unsure', 'busy')),
  topic text check (topic in ('refund', 'complaint', 'partnership', 'health', 'legal')),
  created_at timestamptz not null default now()
);
create index ai_drafts_workspace_idx on public.ai_drafts (workspace_id, asked_at desc);

-- 商家同意留著下次用的回答
create table public.ai_answers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  channel_id uuid not null references public.channels (id) on delete cascade,
  -- 問題是這位顧客的原話，刪除他的資料時一起刪
  contact_id uuid not null references public.contacts (id) on delete cascade,
  question text not null check (char_length(question) between 1 and 300),
  answer text not null check (char_length(answer) between 1 and 300),
  created_at timestamptz not null default now()
);
create index ai_answers_channel_idx on public.ai_answers (channel_id, created_at desc);
create index ai_answers_contact_idx on public.ai_answers (contact_id);

alter table public.ai_drafts enable row level security;
alter table public.ai_answers enable row level security;
revoke all on public.ai_drafts, public.ai_answers from anonymous, authenticated;
grant select, delete on public.ai_drafts, public.ai_answers to authenticated;
grant all on public.ai_drafts, public.ai_answers to service_role;
create policy ai_drafts_select on public.ai_drafts for select to authenticated using (public.is_member(workspace_id));
create policy ai_drafts_delete on public.ai_drafts for delete to authenticated using (public.is_member(workspace_id));
create policy ai_answers_select on public.ai_answers for select to authenticated using (public.is_member(workspace_id));
create policy ai_answers_delete on public.ai_answers for delete to authenticated using (public.is_member(workspace_id));

-- 記下這位顧客在等。已經在等的人半小時內又傳訊息，不重複通知。
create function public.mark_waiting(p_contact uuid, p_reason text, p_at timestamptz)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.contacts c
  set waiting_since = coalesce(c.waiting_since, p_at),
      waiting_reason = case when c.waiting_reason = 'human' or (c.waiting_reason = 'draft' and p_reason = 'message') then c.waiting_reason else p_reason end,
      waiting_notified_at = case when c.waiting_since is null or c.waiting_notified_at < now() - interval '30 minutes' then null else c.waiting_notified_at end
  where c.id = p_contact;
$$;

create function public.save_ai_draft(
  p_contact uuid, p_reply_to text, p_question text, p_asked_at timestamptz, p_body text, p_reason text, p_topic text
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.ai_drafts (contact_id, workspace_id, channel_id, reply_to, question, asked_at, body, reason, topic)
  select c.id, c.workspace_id, c.channel_id, p_reply_to, p_question, p_asked_at, p_body, p_reason, p_topic
  from public.contacts c where c.id = p_contact
  on conflict (contact_id) do update
  set id = gen_random_uuid(), reply_to = excluded.reply_to, question = excluded.question, asked_at = excluded.asked_at,
      body = excluded.body, reason = excluded.reason, topic = excluded.topic, created_at = now()
  -- 比較早的訊息晚處理完，不蓋掉新的；同一則重來也不換掉商家正在改的
  where public.ai_drafts.asked_at <= excluded.asked_at and public.ai_drafts.reply_to <> excluded.reply_to;
  select public.mark_waiting(p_contact, 'draft', p_asked_at);
$$;

-- 商家在收件匣送出回覆。p_draft 有值時代表是從草稿來的：草稿已經送出、丟掉或換新，就不送。
create function public.send_inbox_reply(p_workspace uuid, p_contact uuid, p_body text, p_draft uuid, p_learn_question text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_channel uuid;
  v_draft public.ai_drafts;
begin
  select c.channel_id into v_channel from public.contacts c where c.id = p_contact and c.workspace_id = p_workspace;
  if not found then
    return false;
  end if;
  if p_draft is not null then
    delete from public.ai_drafts d where d.id = p_draft and d.contact_id = p_contact returning d.* into v_draft;
    if not found then
      return false;
    end if;
  end if;
  delete from public.ai_drafts d where d.contact_id = p_contact;
  update public.contacts c set waiting_since = null, waiting_reason = null, waiting_notified_at = null where c.id = p_contact;
  insert into public.messages (workspace_id, channel_id, contact_id, direction, kind, body, payload, source, status)
  values (
    p_workspace, v_channel, p_contact, 'out', 'dm', p_body,
    case when p_draft is null then '{}'::jsonb else jsonb_build_object('reply_to', v_draft.reply_to, 'approved', true) end,
    case when v_draft.body = p_body then 'ai' else 'agent' end, 'queued'
  );
  if p_draft is not null and p_learn_question <> '' then
    -- 同一個問題只留最新的回答，每個帳號最多留 100 則
    delete from public.ai_answers a where a.channel_id = v_channel and a.question = p_learn_question;
    insert into public.ai_answers (workspace_id, channel_id, contact_id, question, answer) values (p_workspace, v_channel, p_contact, p_learn_question, p_body);
    delete from public.ai_answers a where a.id in (
      select x.id from public.ai_answers x where x.channel_id = v_channel order by x.created_at desc, x.id offset 100
    );
  end if;
  return true;
end;
$$;

-- 收通知的裝置。跟著登入狀態走：登出、改密碼、太久沒用或刪除帳號，就不會再收到。
create table public.push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references accounts.users (id) on delete cascade,
  session_hash text not null references accounts.sessions (token_hash) on delete cascade,
  endpoint text not null unique check (char_length(endpoint) <= 1000),
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index push_devices_user_idx on public.push_devices (user_id, created_at desc);
create index push_devices_session_idx on public.push_devices (session_hash);
alter table public.push_devices enable row level security;
revoke all on public.push_devices from anonymous, authenticated;
grant all on public.push_devices to service_role;

create function public.save_push_device(p_session text, p_user uuid, p_endpoint text, p_p256dh text, p_auth text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.push_devices (user_id, session_hash, endpoint, p256dh, auth) values (p_user, p_session, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
  set user_id = excluded.user_id, session_hash = excluded.session_hash, p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
  -- 每個人最多 5 台，換手機時舊的自然被擠掉
  delete from public.push_devices d where d.id in (
    select x.id from public.push_devices x where x.user_id = p_user order by x.created_at desc, x.id offset 5
  );
$$;

-- 認領一個工作區裡還沒通知的顧客（最多 3 位），連同要通知的裝置與擁有者的信箱。沒有時回傳空值。模擬帳號不通知。
create function public.claim_waiting_notices()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workspace uuid;
  v_fans jsonb;
begin
  select c.workspace_id into v_workspace
  from public.contacts c join public.channels ch on ch.id = c.channel_id
  where c.waiting_since is not null and c.waiting_notified_at is null and ch.mode = 'live'
  order by c.waiting_since limit 1;
  if v_workspace is null then
    return null;
  end if;
  with due as (
    select c.id, ch.name as channel
    from public.contacts c join public.channels ch on ch.id = c.channel_id
    where c.workspace_id = v_workspace and c.waiting_since is not null and c.waiting_notified_at is null and ch.mode = 'live'
    order by c.waiting_since limit 3
    for update of c skip locked
  ), claimed as (
    update public.contacts c set waiting_notified_at = now() from due where c.id = due.id
    returning c.id, coalesce(nullif(c.display_name, ''), nullif(c.username, '')) as name, due.channel, c.waiting_reason, c.waiting_since
  )
  select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'channel', f.channel, 'reason', f.waiting_reason) order by f.waiting_since) into v_fans from claimed f;
  if v_fans is null then
    return null;
  end if;
  return jsonb_build_object(
    'workspace', v_workspace,
    'fans', v_fans,
    'devices', coalesce((
      select jsonb_agg(jsonb_build_object('id', d.id, 'endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth))
      from (
        select d.* from public.push_devices d
        join public.workspace_members m on m.user_id = d.user_id
        join accounts.sessions s on s.token_hash = d.session_hash
        where m.workspace_id = v_workspace and s.expires_at > now()
        order by d.created_at desc limit 5
      ) d
    ), '[]'),
    'owners', coalesce((select jsonb_agg(e) from public.workspace_owner_emails(v_workspace) e), '[]')
  );
end;
$$;

revoke execute on function
  public.mark_waiting(uuid, text, timestamptz), public.save_push_device(text, uuid, text, text, text), public.claim_waiting_notices(),
  public.save_ai_draft(uuid, text, text, timestamptz, text, text, text), public.send_inbox_reply(uuid, uuid, text, uuid, text)
from public, anonymous, authenticated;
grant execute on function
  public.mark_waiting(uuid, text, timestamptz), public.save_push_device(text, uuid, text, text, text), public.claim_waiting_notices(),
  public.save_ai_draft(uuid, text, text, timestamptz, text, text, text), public.send_inbox_reply(uuid, uuid, text, uuid, text)
to service_role;
