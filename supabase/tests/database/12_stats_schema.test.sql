begin;
select plan(14);

select tests.clear_authentication();
select has_schema('stats', 'stats schema exists');
select has_table('stats', 'refresh_log', 'refresh_log exists');
select ok(not has_schema_privilege('anon', 'stats', 'usage'), 'anon has no usage on stats');
select ok(not has_schema_privilege('authenticated', 'stats', 'usage'), 'authenticated has no usage on stats');
select ok(not has_schema_privilege('service_role', 'stats', 'usage'), 'service_role has no usage on stats');

-- refresh_log stores {"version": n}; compare literals, never live counters.
delete from stats.refresh_log where job = 't';
select is(stats.inputs_changed('t', jsonb_build_object('version', 1)), true, 'changed when no log row');
select stats.record_refresh('t', jsonb_build_object('version', 1));
select is(stats.inputs_changed('t', jsonb_build_object('version', 1)), false, 'unchanged right after record_refresh');
select is(stats.inputs_changed('t', jsonb_build_object('version', 2)), true, 'changed for another version');
select hasnt_function('stats', 'inputs_fingerprint', 'inputs_fingerprint is gone');

-- One shared definition of a first-round upset pick
select is(stats.is_first_round_upset_pick(false, '1', 1, 16, 16), true, 'lower seed picked in round 1 is an upset pick');
select is(stats.is_first_round_upset_pick(false, '1', 1, 16, 1), false, 'favorite picked is not an upset pick');
select is(stats.is_first_round_upset_pick(true, '1', 16, 16, 16), false, 'play-in is not an upset pick');
select is(stats.is_first_round_upset_pick(false, '1', 8, 8, 8), false, 'equal seeds are not an upset pick');
select is(stats.is_first_round_upset_pick(false, '2', 1, 16, 16), false, 'later rounds are not first-round upset picks');

select * from finish();
rollback;
