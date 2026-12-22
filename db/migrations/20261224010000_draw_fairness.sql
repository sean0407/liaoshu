-- 抽獎審查後的修正：
--   1. 上線的抽獎一定要有主辦人、獎品、規則與截止時間；截止時間不能改到過去，已登記的人才不會失去資格。
--   2. 有人送出參加後，獎品、規則與名額就鎖住。
--   3. 抽過獎的活動不能刪除（整個商家刪除時例外），紀錄才留得住。
--   4. 補抽要帶上畫面看到的最後一次抽獎，兩個人同時補抽只會成功一次。
--   5. 每個活動的得獎標籤不同，實際用的標籤存在紀錄裡。
--
-- 回滾：
--   drop trigger activity_pages_keep_draws on public.activity_pages; drop function public.keep_drawn_page();
--   drop function public.draw_winners(uuid, uuid, uuid, uuid, uuid);
--   alter table public.page_draws drop column winner_tag; revoke select (email_key) on public.page_entries from authenticated;
--   再重新執行 20261224000000_draws.sql 裡的 guard_activity_page、draw_winners 與觸發器。

alter table public.page_draws add column winner_tag text not null default '';
alter table public.page_draws alter column winner_tag drop default;

create or replace function public.guard_activity_page()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> 'draft' and new.content ->> 'kind' = 'draw' and (
    new.ends_at is null
    or coalesce(new.content ->> 'organizer', '') !~ '\S'
    or coalesce(new.content ->> 'giftName', '') !~ '\S'
    or coalesce(new.content ->> 'rules', '') !~ '\S'
  ) then
    raise exception 'draw_incomplete';
  end if;
  if tg_op = 'INSERT' then
    return new;
  end if;

  -- 退回草稿就能繞過下面的限制，所以上線過就不能退回。
  if old.status <> 'draft' and new.status = 'draft' then
    raise exception 'no_draft';
  end if;
  if old.status <> 'draft' and new.content ->> 'kind' is distinct from old.content ->> 'kind' then
    raise exception 'kind_locked';
  end if;
  if (new.ends_at is distinct from old.ends_at or (new.status = 'live' and old.status <> 'live'))
     and exists (select 1 from public.page_draws d where d.page_id = old.id) then
    raise exception 'already_drawn';
  end if;
  if old.status <> 'draft' and new.content ->> 'kind' = 'draw' then
    if new.ends_at is distinct from old.ends_at and new.ends_at <= clock_timestamp() then
      raise exception 'draw_ends_past';
    end if;
    if (new.content -> 'rules', new.content -> 'winners', new.content -> 'giftName')
         is distinct from (old.content -> 'rules', old.content -> 'winners', old.content -> 'giftName')
       and exists (select 1 from public.page_entries e where e.page_id = old.id) then
      raise exception 'draw_terms_locked';
    end if;
  end if;
  return new;
end;
$$;
drop trigger activity_pages_guard on public.activity_pages;
create trigger activity_pages_guard before insert or update on public.activity_pages
  for each row execute function public.guard_activity_page();

create or replace function public.keep_drawn_page()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- 刪除整個商家時，商家那一列已經先不見了，這時要讓資料一起刪除。
  if exists (select 1 from public.page_draws d where d.page_id = old.id)
     and exists (select 1 from public.workspaces w where w.id = old.workspace_id) then
    raise exception 'draw_record_kept';
  end if;
  return old;
end;
$$;
create trigger activity_pages_keep_draws before delete on public.activity_pages
  for each row execute function public.keep_drawn_page();
revoke execute on function public.keep_drawn_page() from public, anonymous, authenticated;

drop function public.draw_winners(uuid, uuid, uuid, uuid, text, int);

-- 抽獎。p_after 是畫面上看到的最後一次抽獎，還沒抽過就是空值：空值抽第一次的名額，有值就補抽一位。
-- result：drawn（完成，或同一個 p_draw 之前已經完成）、not_found、not_ended、changed（別人剛抽過）、empty（沒有人可以抽）。
create or replace function public.draw_winners(p_workspace uuid, p_page uuid, p_draw uuid, p_user uuid, p_after uuid)
returns table (result text, winners int)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_page public.activity_pages;
  v_last uuid;
  v_count int;
  v_pool int;
  v_won int;
  v_tag text;
begin
  -- 鎖住活動：兩個人同時按抽獎、或還有人正在確認參加時排隊處理。
  select * into v_page from public.activity_pages a where a.id = p_page and a.workspace_id = p_workspace for update;
  if not found or v_page.status = 'draft' or v_page.content ->> 'kind' is distinct from 'draw' then
    return query select 'not_found'::text, 0;
    return;
  end if;
  if exists (select 1 from public.page_draws d where d.id = p_draw and d.page_id = p_page) then
    return query select 'drawn'::text, (select count(*)::int from public.page_draw_winners w where w.draw_id = p_draw);
    return;
  end if;
  if v_page.ends_at is null or v_page.ends_at > clock_timestamp() then
    return query select 'not_ended'::text, 0;
    return;
  end if;
  select d.id into v_last from public.page_draws d where d.page_id = p_page order by d.drawn_at desc limit 1;
  if v_last is distinct from p_after then
    return query select 'changed'::text, 0;
    return;
  end if;

  select count(distinct e.person_id) into v_pool
  from public.page_entries e
  where e.page_id = p_page and e.confirmed_at is not null
    and not exists (select 1 from public.page_draw_winners w where w.page_id = p_page and w.person_id = e.person_id);
  if v_pool = 0 then
    return query select 'empty'::text, 0;
    return;
  end if;

  -- 同一個商家的抽獎一次處理一個：標籤不會撞名，也不會為了貼標籤互相卡住。
  perform pg_advisory_xact_lock(hashtextextended('draw:' || p_workspace, 0));
  select d.winner_tag into v_tag from public.page_draws d where d.page_id = p_page and d.kind = 'first';
  if v_tag is null then
    v_tag := left('得獎：' || v_page.title, 30);
    if exists (select 1 from public.page_draws d where d.workspace_id = p_workspace and d.winner_tag = v_tag) then
      v_tag := left('得獎：' || v_page.title, 19) || ' ' || left(v_page.slug, 10);
    end if;
  end if;

  v_count := case when p_after is null then least(greatest((v_page.content ->> 'winners')::int, 1), 100) else 1 end;
  insert into public.page_draws (id, workspace_id, page_id, kind, requested, pool, prize, rules, winner_tag, drawn_by, drawn_at)
  values (p_draw, p_workspace, p_page, case when p_after is null then 'first' else 'extra' end, v_count, v_pool,
          v_page.content ->> 'giftName', v_page.content ->> 'rules', v_tag, p_user, clock_timestamp());

  -- gen_random_uuid 用系統的安全亂數，每個人機會相同；同一人用幾個信箱參加都只有一次機會。
  insert into public.page_draw_winners (workspace_id, draw_id, page_id, person_id, position)
  select p_workspace, p_draw, p_page, r.person_id, row_number() over (order by r.lot)
  from (
    select c.person_id, gen_random_uuid() as lot
    from (
      select distinct e.person_id
      from public.page_entries e
      where e.page_id = p_page and e.confirmed_at is not null
        and not exists (select 1 from public.page_draw_winners w where w.page_id = p_page and w.person_id = e.person_id)
    ) c
    order by lot
    limit v_count
  ) r;
  get diagnostics v_won = row_count;

  update public.people p set tags = p.tags || v_tag
  from public.page_draw_winners w
  where w.draw_id = p_draw and p.id = w.person_id and not (v_tag = any (p.tags));

  return query select 'drawn'::text, v_won;
end;
$$;
revoke execute on function public.draw_winners(uuid, uuid, uuid, uuid, uuid) from public, anonymous, authenticated;
grant execute on function public.draw_winners(uuid, uuid, uuid, uuid, uuid) to service_role;

-- 開獎區要顯示粉絲參加這個活動用的信箱。成員只看得到已確認的紀錄，這些信箱本來就在粉絲名單裡。
grant select (email_key) on public.page_entries to authenticated;
