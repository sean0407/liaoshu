-- 寄信額度一次檢查完，全部在上限內才一起扣；任何一項超過就都不扣。
-- 退還時要指明是哪一個週期扣的，週期已經換新就不退，免得少算新週期的次數。
--
-- 回滾：
--   drop function public.take_rate_limits(text[], int[], int[]), public.release_rate_limits(text[], timestamptz[]), public.purge_rate_limits();
--   再重新執行 20261222020000_review_fixes.sql 裡的 release_rate_limit 與對應的權限。

drop function public.release_rate_limit(text);

-- exceeded：第一個超過上限的項目序號（從 1 開始），都沒超過時是 null。
create or replace function public.take_rate_limits(p_keys text[], p_windows int[], p_maxes int[])
returns table (exceeded int, window_starts timestamptz[])
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item record;
  v_count int;
  v_start timestamptz;
  v_exceeded int;
  v_starts timestamptz[] := array_fill(null::timestamptz, array[cardinality(p_keys)]);
begin
  -- 依 key 的順序上鎖，同時送出的人才不會互相卡死。
  for v_item in
    select u.key, u.win, u.max, u.pos::int as pos
    from unnest(p_keys, p_windows, p_maxes) with ordinality as u (key, win, max, pos)
    order by u.key
  loop
    insert into public.rate_limits as r (key, window_start, count)
    values (v_item.key, now(), 0)
    on conflict (key) do update
    set count = case when r.window_start <= now() - make_interval(secs => v_item.win) then 0 else r.count end,
        window_start = case when r.window_start <= now() - make_interval(secs => v_item.win) then now() else r.window_start end
    returning r.count, r.window_start into v_count, v_start;
    v_starts[v_item.pos] := v_start;
    if v_count >= v_item.max then
      v_exceeded := least(v_exceeded, v_item.pos);
    end if;
  end loop;
  if v_exceeded is null then
    update public.rate_limits r set count = r.count + 1 where r.key = any (p_keys);
  end if;
  return query select v_exceeded, v_starts;
end;
$$;

create or replace function public.release_rate_limits(p_keys text[], p_window_starts timestamptz[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.rate_limits r where r.key = any (p_keys) order by r.key for update;
  update public.rate_limits r
  set count = greatest(r.count - 1, 0)
  from unnest(p_keys, p_window_starts) as u (key, window_start)
  where r.key = u.key and r.window_start = u.window_start;
end;
$$;

-- 清掉過期的次數。正在使用的先跳過，下次再清。
create or replace function public.purge_rate_limits()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.rate_limits
  where key in (
    select r.key from public.rate_limits r
    where r.window_start < now() - interval '1 day'
    for update skip locked
  );
$$;

revoke execute on function public.take_rate_limits(text[], int[], int[]) from public, anonymous, authenticated;
grant execute on function public.take_rate_limits(text[], int[], int[]) to service_role;
revoke execute on function public.release_rate_limits(text[], timestamptz[]) from public, anonymous, authenticated;
grant execute on function public.release_rate_limits(text[], timestamptz[]) to service_role;
revoke execute on function public.purge_rate_limits() from public, anonymous, authenticated;
grant execute on function public.purge_rate_limits() to service_role;
