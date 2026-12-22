-- Tip Tracker database. Paste all of this into the Supabase SQL editor and run it.
-- Running it again is safe: it keeps accounts and shifts and refreshes the functions.
--
-- The website can only call the functions at the bottom. The tables sit in a private
-- schema that the public key cannot read, so every read and write goes through a
-- signed-in session and only ever touches that person's own rows.

create extension if not exists pgcrypto with schema extensions;
create schema if not exists app;
revoke all on schema app from public;

create table if not exists app.accounts (
  id uuid primary key default gen_random_uuid(),
  username text not null,
  pin_hash text not null,
  wage_cents integer check (wage_cents between 0 and 100000),
  tip_out_percent numeric(5, 2) check (tip_out_percent between 0 and 100),
  wrong_tries integer not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists accounts_username on app.accounts (lower(username));

create table if not exists app.sessions (
  token_hash bytea primary key,
  account_id uuid not null references app.accounts on delete cascade,
  last_used timestamptz not null default now()
);
create index if not exists sessions_account on app.sessions (account_id);

create table if not exists app.shifts (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references app.accounts on delete cascade,
  work_date date not null check (work_date between '2020-01-01' and '2100-01-01'),
  kind text not null check (kind in ('tipped', 'training')),
  start_time time,
  end_time time,
  hours numeric(5, 2) not null check (hours > 0 and hours <= 24),
  net_sales integer not null check (net_sales between 0 and 10000000),
  card_tips integer not null check (card_tips between 0 and 10000000),
  cash_tips integer not null check (cash_tips between 0 and 10000000),
  wage_cents integer not null check (wage_cents between 0 and 100000),
  tip_out_percent numeric(5, 2) not null check (tip_out_percent between 0 and 100)
);
create index if not exists shifts_account on app.shifts (account_id, work_date);

create table if not exists app.attempts (
  source text not null,
  kind text not null,
  at timestamptz not null default now()
);
create index if not exists attempts_lookup on app.attempts (source, kind, at);

alter table app.accounts enable row level security;
alter table app.sessions enable row level security;
alter table app.shifts enable row level security;
alter table app.attempts enable row level security;

-- Helpers -------------------------------------------------------------------

create or replace function app.caller() returns text
language sql stable set search_path = '' as $$
  select coalesce(h ->> 'cf-connecting-ip', h ->> 'x-forwarded-for', 'unknown')
  from (select nullif(current_setting('request.headers', true), '')::json as h) r
$$;

create or replace function app.too_many(p_kind text, p_limit integer) returns boolean
language plpgsql set search_path = '' as $$
begin
  delete from app.attempts where at < now() - interval '1 hour';
  return (select count(*) from app.attempts
          where source = app.caller() and kind = p_kind) >= p_limit;
end $$;

create or replace function app.new_session(p_account uuid) returns text
language plpgsql set search_path = '' as $$
declare v_token text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  delete from app.sessions where last_used < now() - interval '90 days';
  insert into app.sessions (token_hash, account_id)
  values (extensions.digest(v_token, 'sha256'), p_account);
  return v_token;
end $$;

create or replace function app.account_for(p_token text) returns uuid
language plpgsql set search_path = '' as $$
declare v_account uuid;
begin
  update app.sessions set last_used = now()
  where token_hash = extensions.digest(coalesce(p_token, ''), 'sha256')
    and last_used > now() - interval '90 days'
  returning account_id into v_account;
  if v_account is null then
    raise exception 'signed_out' using errcode = 'P0001';
  end if;
  return v_account;
end $$;

-- Checks a code and counts wrong tries. After every 5 wrong tries in a row the
-- account locks: 15 minutes, then 30, then 60, doubling up to 24 hours.
create or replace function app.check_pin(p_account uuid, p_pin text) returns text
language plpgsql set search_path = '' as $$
declare v app.accounts; v_tries integer;
begin
  select * into v from app.accounts where id = p_account for update;
  if v.locked_until > now() then return 'locked'; end if;
  if v.pin_hash = extensions.crypt(coalesce(p_pin, ''), v.pin_hash) then
    update app.accounts set wrong_tries = 0, locked_until = null where id = p_account;
    return 'ok';
  end if;
  v_tries := v.wrong_tries + 1;
  update app.accounts set
    wrong_tries = v_tries,
    locked_until = case when v_tries % 5 = 0 then
      now() + least(interval '24 hours',
                    interval '15 minutes' * power(2, least(v_tries / 5 - 1, 10))) end
  where id = p_account;
  return case when v_tries % 5 = 0 then 'locked' else 'wrong' end;
end $$;

create or replace function app.pin_problem(p_pin text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_pin is null or p_pin !~ '^[0-9]{4}$' then 'bad_pin'
    when p_pin ~ '^(.)\1\1\1$' or p_pin in ('1234', '4321', '2580', '1212') then 'easy_pin'
  end
$$;

-- Functions the website calls -----------------------------------------------
-- Expected problems come back as {"error": "..."} instead of an exception, because
-- an exception would undo the wrong-try counter.

create or replace function public.tt_sign_up(p_username text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_name text := btrim(coalesce(p_username, '')); v_problem text;
begin
  if v_name !~ '^[A-Za-z0-9_.-]{3,20}$' then return '{"error": "bad_username"}'; end if;
  v_problem := app.pin_problem(p_pin);
  if v_problem is not null then return jsonb_build_object('error', v_problem); end if;
  if app.too_many('sign_up', 30) then return '{"error": "slow_down"}'; end if;
  if (select count(*) from app.accounts) >= 500 then return '{"error": "full"}'; end if;
  insert into app.attempts (source, kind) values (app.caller(), 'sign_up');
  insert into app.accounts (username, pin_hash)
  values (v_name, extensions.crypt(p_pin, extensions.gen_salt('bf', 10)))
  on conflict do nothing returning id into v_id;
  if v_id is null then return '{"error": "taken"}'; end if;
  return jsonb_build_object('token', app.new_session(v_id));
end $$;

create or replace function public.tt_sign_in(p_username text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_result text;
begin
  if app.too_many('wrong_pin', 40) then return '{"error": "slow_down"}'; end if;
  select id into v_id from app.accounts where lower(username) = lower(btrim(p_username));
  if v_id is null then
    -- Same work as a real check, so timing doesn't reveal which names exist.
    perform extensions.crypt(coalesce(p_pin, ''), extensions.gen_salt('bf', 10));
    v_result := 'wrong';
  else
    v_result := app.check_pin(v_id, p_pin);
  end if;
  if v_result = 'ok' then return jsonb_build_object('token', app.new_session(v_id)); end if;
  insert into app.attempts (source, kind) values (app.caller(), 'wrong_pin');
  return jsonb_build_object('error', v_result);
end $$;

create or replace function public.tt_sign_out(p_token text) returns void
language sql security definer set search_path = '' as $$
  delete from app.sessions
  where token_hash = extensions.digest(coalesce(p_token, ''), 'sha256')
$$;

create or replace function public.tt_load(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid := app.account_for(p_token);
begin
  return (
    select jsonb_build_object(
      'username', a.username,
      'wage', a.wage_cents,
      'tipOutPercent', a.tip_out_percent,
      'shifts', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', s.id, 'date', s.work_date, 'kind', s.kind,
          'start', to_char(s.start_time, 'HH24:MI'), 'end', to_char(s.end_time, 'HH24:MI'),
          'hours', s.hours, 'netSales', s.net_sales, 'cardTips', s.card_tips,
          'cashTips', s.cash_tips, 'wage', s.wage_cents, 'tipOutPercent', s.tip_out_percent))
        from app.shifts s where s.account_id = a.id), '[]'::jsonb))
    from app.accounts a where a.id = v_id);
end $$;

create or replace function public.tt_save_rates(p_token text, p_wage integer, p_tip_out numeric)
returns void language plpgsql security definer set search_path = '' as $$
declare v_id uuid := app.account_for(p_token);
begin
  if p_wage is null or p_tip_out is null then raise exception 'missing_rates'; end if;
  update app.accounts set wage_cents = p_wage, tip_out_percent = p_tip_out where id = v_id;
end $$;

-- Adds a shift, or changes one when the id is already this person's.
create or replace function public.tt_save_shift(p_token text, p_shift jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_account uuid := app.account_for(p_token); v_id uuid := (p_shift ->> 'id')::uuid;
begin
  if v_id is not null then
    delete from app.shifts where id = v_id and account_id = v_account;
    if not found then raise exception 'not_found'; end if;
  elsif (select count(*) from app.shifts where account_id = v_account) >= 3000 then
    raise exception 'full';
  end if;
  insert into app.shifts (id, account_id, work_date, kind, start_time, end_time, hours,
                          net_sales, card_tips, cash_tips, wage_cents, tip_out_percent)
  values (coalesce(v_id, gen_random_uuid()), v_account, (p_shift ->> 'date')::date,
          p_shift ->> 'kind', nullif(p_shift ->> 'start', '')::time,
          nullif(p_shift ->> 'end', '')::time, (p_shift ->> 'hours')::numeric,
          (p_shift ->> 'netSales')::integer, (p_shift ->> 'cardTips')::integer,
          (p_shift ->> 'cashTips')::integer, (p_shift ->> 'wage')::integer,
          (p_shift ->> 'tipOutPercent')::numeric)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.tt_delete_shift(p_token text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_account uuid := app.account_for(p_token);
begin
  delete from app.shifts where id = p_id and account_id = v_account;
end $$;

create or replace function public.tt_change_pin(p_token text, p_old text, p_new text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid := app.account_for(p_token); v_problem text := app.pin_problem(p_new);
begin
  if v_problem is not null then return jsonb_build_object('error', v_problem); end if;
  v_problem := app.check_pin(v_id, p_old);
  if v_problem <> 'ok' then return jsonb_build_object('error', v_problem); end if;
  update app.accounts set pin_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 10))
  where id = v_id;
  delete from app.sessions where account_id = v_id
    and token_hash <> extensions.digest(p_token, 'sha256');
  return '{"ok": true}';
end $$;

create or replace function public.tt_delete_account(p_token text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid := app.account_for(p_token); v_result text;
begin
  v_result := app.check_pin(v_id, p_pin);
  if v_result <> 'ok' then return jsonb_build_object('error', v_result); end if;
  delete from app.accounts where id = v_id;
  return '{"ok": true}';
end $$;

-- For whoever runs the site, from the SQL editor only. Gives someone a new code:
--   select app.reset_pin('their_username', '4826');
create or replace function app.reset_pin(p_username text, p_pin text) returns text
language plpgsql set search_path = '' as $$
declare v_id uuid;
begin
  if app.pin_problem(p_pin) is not null then return 'Pick a different 4-digit code.'; end if;
  update app.accounts set wrong_tries = 0, locked_until = null,
    pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 10))
  where lower(username) = lower(btrim(p_username)) returning id into v_id;
  if v_id is null then return 'No account has that username.'; end if;
  delete from app.sessions where account_id = v_id;
  return 'Done. They can sign in with the new code.';
end $$;

-- Permissions ---------------------------------------------------------------

revoke all on all tables in schema app from public, anon, authenticated;
revoke all on all functions in schema app from public, anon, authenticated;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.proname like 'tt\_%' loop
    execute format('revoke all on function %s from public, authenticated', f);
    execute format('grant execute on function %s to anon', f);
  end loop;
end $$;
