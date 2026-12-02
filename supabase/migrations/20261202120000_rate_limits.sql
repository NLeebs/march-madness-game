-- Step 14, finding 4: Postgres-backed rate limiting (replaces the per-instance in-memory limiter).
-- Safe with the deployed app code: this only adds objects; nothing existing is changed.

create table public.rate_limits (
  key text not null,
  window_start timestamptz not null,
  count integer not null,
  primary key (key, window_start)
);

alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;

-- Checks each (key, window, limit) in array order. For each counted check (p_increments[i] true,
-- the default when p_increments is null) it upserts the current window's counter and increments
-- it, and denies when the new count exceeds the limit. An uncounted check (false) only reads the
-- counter and denies when it has already reached the limit; the app checks the site-wide bracket
-- cap this way before a save and counts it after the save. The first denied check stops the loop
-- and is returned with the seconds until its window ends; later windows are not touched.
-- All allowed -> one row of (null, null).
create function public.check_rate_limits(
  p_keys text[], p_window_seconds integer[], p_limits integer[], p_increments boolean[] default null)
returns table(denied_key text, retry_after_seconds integer)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  i integer;
  n integer := coalesce(array_length(p_keys, 1), 0);
  v_window_start timestamptz;
  v_count integer;
begin
  if n = 0 or n <> coalesce(array_length(p_window_seconds, 1), 0) or n <> coalesce(array_length(p_limits, 1), 0) then
    raise exception 'check_rate_limits: arrays must be non-empty and the same length';
  end if;
  if p_increments is not null and n <> coalesce(array_length(p_increments, 1), 0) then
    raise exception 'check_rate_limits: p_increments must match the other arrays';
  end if;

  for i in 1 .. n loop
    v_window_start := to_timestamp(
      floor(extract(epoch from now()) / p_window_seconds[i]) * p_window_seconds[i]);

    if p_increments is null or p_increments[i] then
      insert into public.rate_limits as r (key, window_start, count)
      values (p_keys[i], v_window_start, 1)
      on conflict (key, window_start) do update set count = r.count + 1
      returning r.count into v_count;
    else
      -- Uncounted: denied once the window already holds p_limits[i].
      select r.count + 1 into v_count
      from public.rate_limits r
      where r.key = p_keys[i] and r.window_start = v_window_start;
      v_count := coalesce(v_count, 1);
    end if;

    if v_count > p_limits[i] then
      denied_key := p_keys[i];
      retry_after_seconds := greatest(1, ceil(extract(epoch from
        v_window_start + make_interval(secs => p_window_seconds[i]) - now()))::integer);
      return next;
      return;
    end if;
  end loop;

  denied_key := null;
  retry_after_seconds := null;
  return next;
end;
$$;

revoke execute on function public.check_rate_limits(text[], integer[], integer[], boolean[]) from public, anon, authenticated;
grant execute on function public.check_rate_limits(text[], integer[], integer[], boolean[]) to service_role;

select cron.schedule('Prune Rate Limits', '17 * * * *',
  $$delete from public.rate_limits where window_start < now() - interval '2 days'$$);
