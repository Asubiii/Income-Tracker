#!/bin/sh
# Runs setup.sql twice and the checks in setup.test.sql on a temporary Postgres.
set -e
here=$(cd "$(dirname "$0")" && pwd)
export PGHOST="${PGHOST:-/tmp}" PGUSER="${PGUSER:-postgres}"
db=tip_tracker_test_$$
createdb "$db"
trap 'dropdb "$db"' EXIT
psql -qd "$db" -c "do \$\$ begin create role anon; exception when duplicate_object then end \$\$;
  do \$\$ begin create role authenticated; exception when duplicate_object then end \$\$;
  create schema extensions; grant usage on schema extensions to anon"
psql -qv ON_ERROR_STOP=1 -d "$db" -f "$here/../database/setup.sql" 
psql -qv ON_ERROR_STOP=1 -d "$db" -f "$here/../database/setup.sql" 2>/dev/null
psql -qAtd "$db" -f "$here/setup.test.sql" 2>&1 | grep -E 'ok:|ERROR|FAILED' | sed 's/.*NOTICE:  //'
