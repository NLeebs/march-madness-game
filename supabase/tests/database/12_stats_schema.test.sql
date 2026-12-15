begin;
select plan(18);

select tests.clear_authentication();
select has_schema('stats', 'stats schema exists');
select has_table('stats', 'refresh_log', 'refresh_log exists');
select ok(not has_schema_privilege('anon', 'stats', 'usage'), 'anon has no usage on stats');
select ok(not has_schema_privilege('authenticated', 'stats', 'usage'), 'authenticated has no usage on stats');
select ok(not has_schema_privilege('service_role', 'stats', 'usage'), 'service_role has no usage on stats');

-- claim_input_changes(job): true when the job must rebuild. 't' is no real job.
delete from stats.refresh_log where job = 't';
select is(stats.claim_input_changes('t'), true, 'changed when no log row');
select stats.record_refresh('t');
select is(stats.claim_input_changes('t'), false, 'unchanged right after record_refresh');
insert into stats.input_changes (job) values ('t'), ('t'), ('other');
select is(stats.claim_input_changes('t'), true, 'changed when change rows are waiting');
select is(stats.claim_input_changes('t'), false, 'the claim consumes all of the job''s rows');
select is((select count(*) from stats.input_changes where job = 'other'), 1::bigint, 'another job''s rows are left alone');
delete from stats.refresh_log where job = 't';
insert into stats.input_changes (job) values ('t');
select is(stats.claim_input_changes('t'), true, 'changed when there is no log row and a change is waiting');
select is((select count(*) from stats.input_changes where job = 't'), 0::bigint, 'and the change is still consumed');
select hasnt_function('stats', 'inputs_fingerprint', 'inputs_fingerprint is gone');

-- One shared definition of a first-round upset pick
select is(stats.is_first_round_upset_pick(false, '1', 1, 16, 16), true, 'lower seed picked in round 1 is an upset pick');
select is(stats.is_first_round_upset_pick(false, '1', 1, 16, 1), false, 'favorite picked is not an upset pick');
select is(stats.is_first_round_upset_pick(true, '1', 16, 16, 16), false, 'play-in is not an upset pick');
select is(stats.is_first_round_upset_pick(false, '1', 8, 8, 8), false, 'equal seeds are not an upset pick');
select is(stats.is_first_round_upset_pick(false, '2', 1, 16, 16), false, 'later rounds are not first-round upset picks');

select * from finish();
rollback;
