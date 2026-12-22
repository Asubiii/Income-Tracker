-- Checks the database rules against a throwaway Postgres:  sh test/database.sh
\set ON_ERROR_STOP on
create function pg_temp.check(ok boolean, what text) returns void language plpgsql as
$$ begin if ok is not true then raise exception 'FAILED: %', what; end if; raise notice 'ok: %', what; end $$;
create function pg_temp.fails(command text) returns boolean language plpgsql as
$$ begin execute command; return false; exception when others then return true; end $$;
create temp table t (k text primary key, v text);
grant all on t to anon;
set role anon;
select set_config('request.headers', '{"cf-connecting-ip":"1.1.1.1"}', false);

select pg_temp.check(tt_sign_up('ab', '4826') ->> 'error' = 'bad_username', 'short username refused');
select pg_temp.check(tt_sign_up('sam_t', '482') ->> 'error' = 'bad_pin', 'three digits refused');
select pg_temp.check(tt_sign_up('sam_t', '1234') ->> 'error' = 'easy_pin', '1234 refused');
insert into t select 'sam', tt_sign_up('sam_t', '4826') ->> 'token';
insert into t select 'lee', tt_sign_up('lee', '7391') ->> 'token';
select pg_temp.check(length(v) = 64, 'sign up returns a session') from t;
select pg_temp.check(tt_sign_up('SAM_T', '5555x') ->> 'error' = 'bad_pin', 'letters refused');
select pg_temp.check(tt_sign_up('SAM_T', '5937') ->> 'error' = 'taken', 'same name in capitals refused');
select pg_temp.check(tt_sign_in(' Sam_T ', '4826') ? 'token', 'sign in works');

select tt_save_rates(v, 500, 5) from t where k = 'sam';
insert into t select 'shift', tt_save_shift(v, '{"date":"2026-12-09","kind":"tipped","start":"11:05","end":"15:56","hours":4.85,"netSales":50000,"cardTips":9000,"cashTips":500,"wage":500,"tipOutPercent":5}') from t where k = 'sam';
select pg_temp.check(tt_load(v) #>> '{shifts,0,start}' = '11:05' and tt_load(v) ->> 'wage' = '500', 'saved shift loads') from t where k = 'sam';
select pg_temp.check(tt_load(v) -> 'shifts' = '[]', 'another person sees none of it') from t where k = 'lee';
select tt_delete_shift((select v from t where k = 'lee'), (select v from t where k = 'shift')::uuid);
select pg_temp.check(pg_temp.fails(format('select tt_save_shift(%L, %L)', (select v from t where k = 'lee'),
  json_build_object('id', (select v from t where k = 'shift'), 'date', '2026-12-09', 'kind', 'tipped', 'hours', 1,
  'netSales', 0, 'cardTips', 0, 'cashTips', 0, 'wage', 0, 'tipOutPercent', 0))), 'another person cannot change it');
select pg_temp.check(jsonb_array_length(tt_load(v) -> 'shifts') = 1, 'another person cannot delete it') from t where k = 'sam';
select tt_save_shift((select v from t where k = 'sam'), jsonb_build_object('id', (select v from t where k = 'shift'),
  'date', '2026-12-10', 'kind', 'tipped', 'hours', 5, 'netSales', 1, 'cardTips', 2, 'cashTips', 3, 'wage', 4, 'tipOutPercent', 5));
select pg_temp.check(jsonb_array_length(tt_load(v) -> 'shifts') = 1 and tt_load(v) #>> '{shifts,0,date}' = '2026-12-10', 'editing replaces the shift') from t where k = 'sam';

select pg_temp.check(pg_temp.fails('select * from app.accounts'), 'public key cannot read accounts');
select pg_temp.check(pg_temp.fails('select * from app.shifts'), 'public key cannot read shifts');
select pg_temp.check(pg_temp.fails($$select app.reset_pin('sam_t', '4827')$$), 'public key cannot reset a code');
select pg_temp.check(pg_temp.fails($$select tt_load('nope')$$), 'made-up session refused');
select pg_temp.check(pg_temp.fails('select tt_load(null)'), 'empty session refused');

select tt_sign_in('lee', '0001'), tt_sign_in('lee', '0002'), tt_sign_in('lee', '0003'), tt_sign_in('lee', '0004');
select pg_temp.check(tt_sign_in('lee', '0005') ->> 'error' = 'locked', 'fifth wrong code locks');
select pg_temp.check(tt_sign_in('lee', '7391') ->> 'error' = 'locked', 'right code refused while locked');
select pg_temp.check(tt_load(v) ->> 'username' = 'lee', 'a signed-in phone keeps working while locked') from t where k = 'lee';
reset role;
select pg_temp.check(locked_until between now() + interval '14 min' and now() + interval '16 min', 'first lock is 15 minutes') from app.accounts where username = 'lee';
update app.accounts set locked_until = now() - interval '1 second', wrong_tries = 9 where username = 'lee';
set role anon;
select pg_temp.check(tt_sign_in('lee', '0006') ->> 'error' = 'locked', 'tenth wrong code locks again');
reset role;
select pg_temp.check(locked_until > now() + interval '29 min', 'second lock is longer') from app.accounts where username = 'lee';
update app.accounts set locked_until = now() + interval '1 second', wrong_tries = 100000 where username = 'lee';
select pg_temp.check(app.reset_pin('Lee', '6082') like 'Done%', 'owner can reset a code');
select pg_temp.check(pin_hash not like '%6082%', 'code is stored hashed') from app.accounts where username = 'lee';
set role anon;
select pg_temp.check(pg_temp.fails(format('select tt_load(%L)', v)), 'reset signs old phones out') from t where k = 'lee';
select pg_temp.check(tt_sign_in('lee', '6082') ? 'token', 'new code works');
select count(tt_sign_in('nobody' || n, '1111')) from generate_series(1, 40) n;
select pg_temp.check(tt_sign_in('sam_t', '4826') ->> 'error' = 'slow_down', 'guessing across names is limited');
select set_config('request.headers', '{"cf-connecting-ip":"2.2.2.2"}', false);
select pg_temp.check(tt_sign_in('sam_t', '4826') ? 'token', 'other networks are not affected');
select pg_temp.check(tt_change_pin(v, '0000', '3957') ->> 'error' = 'wrong', 'changing the code needs the old one') from t where k = 'sam';
select pg_temp.check(tt_change_pin(v, '4826', '3957') ? 'ok' and tt_sign_in('sam_t', '3957') ? 'token', 'code can be changed') from t where k = 'sam';
select pg_temp.check(tt_delete_account(v, '3957') ? 'ok', 'account can be deleted') from t where k = 'sam';
reset role;
select pg_temp.check((select count(*) from app.shifts) = 0, 'deleting an account deletes its shifts');
