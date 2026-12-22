-- T10：留言自動回覆可以直接私訊活動頁，私訊裡的一次性連結把留言的人接回同一位粉絲；
-- 每則留言留下處理結果，失敗的可以重試。
--
-- 回滾：
--   drop view public.comment_log;
--   drop function public.retry_comment(uuid, uuid), public.finish_webhook_event(uuid, text, text, uuid, text),
--     public.claim_contact_link(text, text, text), public.contact_of_claim(text, text), public.pause_campaigns_of_page() cascade;
--   drop table public.contact_links;
--   alter table public.page_entries drop column contact_id; alter table public.contacts drop column person_id;
--   alter table public.messages drop column result, drop column result_note, drop column unsure;
--   alter table public.campaigns drop column page_id, drop column dm_text;
--   confirm_page_entry 換回 20261224000000_draws.sql 的版本。

-- ───────────────────────── 留言自動回覆接活動頁 ─────────────────────────

alter table public.campaigns
  add column page_id uuid,
  add column dm_text text not null default '' check (char_length(dm_text) <= 500),
  add constraint campaigns_page_fk foreign key (workspace_id, page_id)
    references public.activity_pages (workspace_id, id) on delete set null (page_id),
  -- 平台規定留言後只能先送一則私訊，所以活動頁和私訊流程只能選一個。
  add constraint campaigns_one_dm check (page_id is null or flow_id is null);
create index campaigns_page_idx on public.campaigns (page_id) where page_id is not null;
grant insert (page_id, dm_text), update (page_id, dm_text) on public.campaigns to authenticated;

-- 活動刪掉後，用它的留言回覆也要停下來，不然會公開回覆「已私訊你」卻沒有私訊。
create function public.pause_campaigns_of_page()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.campaigns c set status = 'paused' where c.page_id = old.id and c.status = 'active';
  return old;
end;
$$;
revoke execute on function public.pause_campaigns_of_page() from public, anonymous, authenticated;
create trigger activity_pages_pause_campaigns before delete on public.activity_pages
  for each row execute function public.pause_campaigns_of_page();

-- ───────────────────────── 留言的人接回同一位粉絲 ─────────────────────────

alter table public.contacts
  add column person_id uuid,
  add constraint contacts_person_fk foreign key (workspace_id, person_id)
    references public.people (workspace_id, id) on delete set null (person_id);
create index contacts_person_idx on public.contacts (person_id) where person_id is not null;

-- 私訊裡的一次性連結。第一個打開的瀏覽器領走，之後把連結轉傳給別人也不會合併到同一位粉絲。
-- 兩個代碼都只存 SHA-256。
create table public.contact_links (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  contact_id uuid not null,
  page_id uuid not null,
  token_hash text not null unique,
  claim_hash text unique,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, contact_id) references public.contacts (workspace_id, id) on delete cascade,
  foreign key (workspace_id, page_id) references public.activity_pages (workspace_id, id) on delete cascade
);
create index contact_links_contact_idx on public.contact_links (contact_id);
create index contact_links_page_idx on public.contact_links (page_id);
create index contact_links_created_idx on public.contact_links (created_at);
alter table public.contact_links enable row level security;
revoke all on public.contact_links from anonymous, authenticated;

alter table public.page_entries
  add column contact_id uuid,
  add constraint page_entries_contact_fk foreign key (workspace_id, contact_id)
    references public.contacts (workspace_id, id) on delete set null (contact_id);
create index page_entries_contact_idx on public.page_entries (contact_id) where contact_id is not null;

-- 領走連結：只有第一次有效，7 天內沒打開就失效。回傳平台名稱，領不到回 null。
create function public.claim_contact_link(p_token_hash text, p_slug text, p_claim_hash text)
returns text
language sql
security definer
set search_path = ''
as $$
  with claimed as (
    update public.contact_links l
    set claim_hash = p_claim_hash, claimed_at = now()
    from public.activity_pages a
    where l.token_hash = p_token_hash and l.page_id = a.id and a.slug = p_slug
      and l.claimed_at is null and l.created_at > now() - interval '7 days'
    returning l.contact_id
  )
  select ch.platform
  from claimed
  join public.contacts c on c.id = claimed.contact_id
  join public.channels ch on ch.id = c.channel_id;
$$;

-- 這個瀏覽器先前領走的連結是哪一位留言的人
create function public.contact_of_claim(p_claim_hash text, p_slug text)
returns table (contact_id uuid, platform text, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, ch.platform, coalesce('@' || nullif(c.username, ''), nullif(c.display_name, ''))
  from public.contact_links l
  join public.activity_pages a on a.id = l.page_id
  join public.contacts c on c.id = l.contact_id
  join public.channels ch on ch.id = c.channel_id
  where l.claim_hash = p_claim_hash and a.slug = p_slug and l.claimed_at > now() - interval '7 days';
$$;

revoke execute on function public.claim_contact_link(text, text, text) from public, anonymous, authenticated;
revoke execute on function public.contact_of_claim(text, text) from public, anonymous, authenticated;
grant execute on function public.claim_contact_link(text, text, text) to service_role;
grant execute on function public.contact_of_claim(text, text) to service_role;

-- 同 20261224000000，多了把留言的人接到這位粉絲。
create or replace function public.confirm_page_entry(p_token_hash text, p_slug text)
returns table (result text, page_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_entry public.page_entries;
  v_person uuid;
  v_kind text;
  v_ends timestamptz;
  v_done boolean;
begin
  -- 網址上的活動要和這封信的活動相同，粉絲看到的主辦人才會是實際收到資料的人。
  select e.* into v_entry
  from public.page_entries e join public.activity_pages a on a.id = e.page_id
  where e.token_hash = p_token_hash and a.slug = p_slug;
  if found then
    -- 抽獎會先鎖住活動，這裡取共用鎖：抽的當下不會有人登記到一半。
    -- 每個流程都先鎖活動、再鎖粉絲，順序一致才不會互相卡死。
    select a.content ->> 'kind', a.ends_at into v_kind, v_ends
    from public.activity_pages a where a.id = v_entry.page_id for share;
    -- 同一個信箱同時確認兩個連結時排隊處理，不會變成兩位粉絲。
    -- delete_person 也先取這把鎖，兩邊順序一致才不會互相卡死。
    perform pg_advisory_xact_lock(hashtextextended('person:' || v_entry.workspace_id || ':email:' || v_entry.email_key, 0));
    select * into v_entry from public.page_entries e where e.token_hash = p_token_hash for update;
  end if;
  if not found then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  if v_entry.confirmed_at is not null then
    return query select 'already'::text, v_entry.page_id;
    return;
  end if;
  if v_kind = 'draw' and v_ends <= clock_timestamp() then
    return query select 'closed'::text, v_entry.page_id;
    return;
  end if;
  if v_entry.created_at < now() - interval '24 hours' then
    return query select 'expired'::text, v_entry.page_id;
    return;
  end if;

  select cp.person_id into v_person
  from public.contact_points cp
  where cp.workspace_id = v_entry.workspace_id and cp.kind = 'email' and cp.value_key = v_entry.email_key;

  v_done := v_person is not null and exists (
    select 1 from public.page_entries e
    where e.page_id = v_entry.page_id and e.email_key = v_entry.email_key and e.confirmed_at is not null
  );

  if not v_done then
    if v_person is null then
      insert into public.people (workspace_id) values (v_entry.workspace_id) returning id into v_person;
      insert into public.contact_points (workspace_id, person_id, kind, value, value_key, verified_at)
      values (v_entry.workspace_id, v_person, 'email', v_entry.email, v_entry.email_key, now());
    else
      -- 退訂之後才送出的，等於重新同意聯絡；送出之後才退訂的，以退訂為準。
      update public.contact_points cp
      set value = v_entry.email,
          verified_at = now(),
          opted_out_at = case when cp.opted_out_at >= v_entry.created_at then cp.opted_out_at end
      where cp.workspace_id = v_entry.workspace_id and cp.kind = 'email' and cp.value_key = v_entry.email_key;
    end if;

    update public.people p
    set tags = (
          select coalesce(array_agg(t.tag order by t.pos), '{}')
          from (
            select u.tag, min(u.pos) as pos
            from unnest(p.tags || v_entry.tags) with ordinality as u (tag, pos)
            group by u.tag
          ) t
        ),
        source_page_id = case when p.first_reachable_at is null then v_entry.page_id else p.source_page_id end,
        first_reachable_at = coalesce(p.first_reachable_at, now())
    where p.id = v_person;

    update public.page_entries e set confirmed_at = now(), person_id = v_person where e.id = v_entry.id;
  end if;

  -- 用一次性連結進來、又驗證了這個信箱，才把留言的人接到這位粉絲。已經接到別人的不改。
  if v_entry.contact_id is not null then
    update public.contacts c set person_id = v_person
    where c.id = v_entry.contact_id and c.workspace_id = v_entry.workspace_id and c.person_id is null;
    if found then
      update public.people p
      set display_name = left(coalesce(nullif(c.display_name, ''), nullif(c.username, '')), 80)
      from public.contacts c
      where p.id = v_person and p.display_name is null and c.id = v_entry.contact_id;
    end if;
  end if;

  return query select case when v_done then 'already' else 'confirmed' end, v_entry.page_id;
end;
$$;

-- ───────────────────────── 每則留言的處理結果 ─────────────────────────

alter table public.messages
  -- 只有顧客的留言會填：handled 有回覆、skipped 沒有回覆（原因在 result_note）、failed 處理失敗
  add column result text check (result in ('handled', 'skipped', 'failed')),
  add column result_note text,
  -- 送出時連線中斷，不知道對方有沒有收到。公開回覆與一般私訊遇到這種情況不再重送。
  add column unsure boolean not null default false;
-- 這個欄位出現之前的留言沒有記結果：有送出回覆的才算有回覆，其他照實說不知道。
update public.messages m
set result = case when r.sent then 'handled' else 'skipped' end,
    result_note = case when r.sent then null else '較早的留言，沒有留下處理結果' end
from (
  select i.id, exists (
    select 1 from public.messages o
    where o.contact_id = i.contact_id and o.direction = 'out' and o.payload ->> 'comment_id' = i.external_id
  ) as sent
  from public.messages i where i.kind = 'comment' and i.direction = 'in'
) r
where r.id = m.id;
-- 舊的失敗紀錄分不出有沒有送到，一律當成不確定，免得重試時公開回覆出現兩則。
update public.messages set unsure = true where direction = 'out' and status = 'failed';
-- 找某則留言的回覆（留言紀錄、重試）
create index messages_comment_replies_idx on public.messages (contact_id, (payload ->> 'comment_id')) where direction = 'out' and kind in ('public_reply', 'private_reply');
create index messages_comments_idx on public.messages (workspace_id, created_at desc) where kind = 'comment' and direction = 'in';

-- 事件處理完：更新事件，如果是留言，同一次把結果記到那則留言上。
create function public.finish_webhook_event(p_event uuid, p_status text, p_error text, p_campaign uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.webhook_events;
begin
  select * into v_event from public.webhook_events e where e.id = p_event for update;
  if not found then
    return;
  end if;
  update public.webhook_events e
  set status = p_status,
      error = p_error,
      processed_at = case when p_status = 'failed' then e.processed_at else now() end,
      -- 處理完就不再需要原始內容（含留言與私訊全文），只留去重用的紀錄。
      payload = case when p_status = 'failed' then e.payload else '{}'::jsonb end
  where e.id = p_event;
  if v_event.kind = 'comment' then
    update public.messages m
    set result = case p_status when 'processed' then 'handled' when 'ignored' then 'skipped' else 'failed' end,
        result_note = p_note,
        campaign_id = coalesce((select c.id from public.campaigns c where c.id = p_campaign and c.workspace_id = m.workspace_id), m.campaign_id)
    from public.channels ch
    where ch.platform = v_event.platform and ch.external_id = v_event.channel_external_id
      and m.channel_id = ch.id and m.direction = 'in' and m.kind = 'comment'
      and m.external_id = v_event.payload ->> 'commentId';
  end if;
end;
$$;
revoke execute on function public.finish_webhook_event(uuid, text, text, uuid, text) from public, anonymous, authenticated;
grant execute on function public.finish_webhook_event(uuid, text, text, uuid, text) to service_role;

-- 重試一則留言：沒送成功的公開回覆與私訊重新排隊；連處理都失敗的，把事件退回等待處理。
-- 已經送出的不會再送。不確定有沒有送到的公開回覆也不重送；私訊可以，平台同一則留言只收一次。
-- 結果：queued 已重新排隊、nothing 沒有可以重試的、too_old 超過平台的 7 天期限、not_found。
create function public.retry_comment(p_workspace uuid, p_message uuid)
returns table (result text, event_id uuid, contact_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_comment public.messages;
  v_event uuid;
  v_count int;
begin
  select * into v_comment from public.messages m
  where m.id = p_message and m.workspace_id = p_workspace and m.kind = 'comment' and m.direction = 'in';
  if not found then
    return query select 'not_found'::text, null::uuid, null::uuid;
    return;
  end if;
  -- 和認領訊息用同一把鎖，連按兩次只會排一次。
  perform 1 from public.contacts c where c.id = v_comment.contact_id for update;
  if v_comment.created_at < now() - interval '7 days' then
    return query select 'too_old'::text, null::uuid, v_comment.contact_id;
    return;
  end if;

  update public.messages m
  set status = 'queued', attempts = 0, error = null, sending_at = null
  where m.contact_id = v_comment.contact_id and m.direction = 'out' and m.status = 'failed'
    and m.payload ->> 'comment_id' = v_comment.external_id
    and (m.kind = 'private_reply' or (m.kind = 'public_reply' and not m.unsure));
  get diagnostics v_count = row_count;

  update public.webhook_events e
  set status = 'pending', attempts = 0, claimed_at = null, error = null
  from public.channels ch
  where ch.id = v_comment.channel_id and e.platform = ch.platform and e.channel_external_id = ch.external_id
    and e.dedupe_key = ch.platform || ':c:' || v_comment.external_id and e.status = 'failed'
  returning e.id into v_event;
  if v_event is not null then
    update public.messages m set result = null, result_note = null where m.id = v_comment.id;
  end if;

  return query select case when v_count > 0 or v_event is not null then 'queued' else 'nothing' end, v_event, v_comment.contact_id;
end;
$$;
revoke execute on function public.retry_comment(uuid, uuid) from public, anonymous, authenticated;
grant execute on function public.retry_comment(uuid, uuid) to service_role;

-- 留言紀錄。以呼叫者身分執行，受 RLS 限制，只看得到自己工作區的。
create view public.comment_log with (security_invoker = true) as
select
  m.id, m.workspace_id, m.channel_id, m.contact_id, m.campaign_id, m.body, m.created_at,
  m.payload ->> 'post_id' as post_id,
  m.result_note as note,
  r.public_status, r.public_error, r.private_status, r.private_error,
  case
    when m.result = 'failed' or r.failed then 'failed'
    when m.result is null or r.waiting then 'waiting'
    when m.result = 'skipped' then 'skipped'
    else 'done'
  end as state,
  coalesce(m.created_at > now() - interval '7 days' and (m.result = 'failed' or r.retryable), false) as can_retry
from public.messages m
left join lateral (
  select
    max(o.status) filter (where o.kind = 'public_reply') as public_status,
    max(o.error) filter (where o.kind = 'public_reply') as public_error,
    max(o.status) filter (where o.kind = 'private_reply') as private_status,
    max(o.error) filter (where o.kind = 'private_reply') as private_error,
    bool_or(o.status = 'failed') as failed,
    bool_or(o.status in ('held', 'queued', 'sending')) as waiting,
    bool_or(o.status = 'failed' and (o.kind = 'private_reply' or not o.unsure)) as retryable
  from public.messages o
  where o.contact_id = m.contact_id and o.direction = 'out' and o.kind in ('public_reply', 'private_reply')
    and o.payload ->> 'comment_id' = m.external_id
) r on true
where m.kind = 'comment' and m.direction = 'in';
revoke all on public.comment_log from public, anonymous, authenticated;
grant select on public.comment_log to authenticated, service_role;
