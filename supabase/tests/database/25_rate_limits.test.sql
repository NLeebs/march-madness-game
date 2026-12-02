begin;
select plan(18);

select has_table('public', 'rate_limits', 'rate_limits exists');
select is((select relrowsecurity from pg_class where oid = 'public.rate_limits'::regclass), true,
  'rate_limits has RLS enabled');
select is_empty($$select 1 from pg_policies where schemaname = 'public' and tablename = 'rate_limits'$$,
  'rate_limits has no policies');

select is(has_function_privilege('anon', 'public.check_rate_limits(text[],integer[],integer[])', 'execute'), false,
  'anon cannot execute check_rate_limits');
select is(has_function_privilege('authenticated', 'public.check_rate_limits(text[],integer[],integer[])', 'execute'), false,
  'authenticated cannot execute check_rate_limits');
select is(has_function_privilege('service_role', 'public.check_rate_limits(text[],integer[],integer[])', 'execute'), true,
  'service_role can execute check_rate_limits');
select is((select count(*) from unnest(array['anon','authenticated']) r
           cross join unnest(array['select','insert','update','delete']) p
           where has_table_privilege(r, 'public.rate_limits', p)), 0::bigint,
  'clients have no privileges on rate_limits');

-- an old window, inserted as postgres before switching role
insert into public.rate_limits (key, window_start, count)
values ('t:old', to_timestamp(floor(extract(epoch from now()) / 60) * 60) - interval '60 seconds', 99);

select tests.authenticate_as_service_role();

select results_eq(
  $$select * from public.check_rate_limits(array['t:a'], array[60], array[2])$$,
  $$values (null::text, null::integer)$$, 'first call is allowed');
select results_eq(
  $$select * from public.check_rate_limits(array['t:a'], array[60], array[2])$$,
  $$values (null::text, null::integer)$$, 'second call is allowed');
select results_eq(
  $$select denied_key, (retry_after_seconds between 1 and 60) from public.check_rate_limits(array['t:a'], array[60], array[2])$$,
  $$values ('t:a'::text, true)$$, 'third call is denied with a retry time of 1-60 seconds');

select results_eq(
  $$select * from public.check_rate_limits(array['t:b'], array[60], array[2])$$,
  $$values (null::text, null::integer)$$, 'a separate key is not affected by a denied one');

select results_eq(
  $$select * from public.check_rate_limits(array['t:m','t:d'], array[60,86400], array[1,100])$$,
  $$values (null::text, null::integer)$$, 'first call across two windows is allowed');
select results_eq(
  $$select denied_key from public.check_rate_limits(array['t:m','t:d'], array[60,86400], array[1,100])$$,
  $$values ('t:m'::text)$$, 'the first window over its limit is the one returned');
select is((select count from public.rate_limits where key = 't:d'), 1,
  'windows after the denied one are not incremented');

select results_eq(
  $$select * from public.check_rate_limits(array['t:old'], array[60], array[1])$$,
  $$values (null::text, null::integer)$$, 'a new window starts from zero');

select throws_ok(
  $$select * from public.check_rate_limits(array['a','b'], array[60], array[1])$$,
  null, null, 'mismatched array lengths raise');
select throws_ok(
  $$select * from public.check_rate_limits(array[]::text[], array[]::integer[], array[]::integer[])$$,
  null, null, 'empty arrays raise');

reset role;
select results_eq(
  $$select schedule::text, command::text from cron.job where jobname = 'Prune Rate Limits'$$,
  $$values ('17 * * * *'::text, 'delete from public.rate_limits where window_start < now() - interval ''2 days'''::text)$$,
  'prune job is scheduled');

select * from finish();
rollback;
