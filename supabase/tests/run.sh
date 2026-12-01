#!/bin/sh
# Поднимает чистый Postgres во временной папке, применяет заглушки, SQL проекта и проверки.
set -e
DIR=$(mktemp -d); PG=/usr/lib/postgresql/16/bin
id -u postgres >/dev/null 2>&1 || true
chown postgres "$DIR" 2>/dev/null || true
RUN="su postgres -c"
$RUN "$PG/initdb -D $DIR/data -A trust -U postgres >/dev/null"
$RUN "$PG/pg_ctl -D $DIR/data -o '-k $DIR -c listen_addresses=' -l $DIR/log start >/dev/null"
trap "$RUN \"$PG/pg_ctl -D $DIR/data stop -m immediate >/dev/null\"; rm -rf $DIR" EXIT
P="psql -h $DIR -U postgres -d postgres -v ON_ERROR_STOP=1 -q"
$P -f supabase/tests/stubs.sql
for f in supabase/sql/*.sql; do $P -f "$f"; done
for t in rls_test usage_test code_test; do
  $P -f supabase/tests/$t.sql > $DIR/out 2>&1 || { grep -v "NOTICE:  ok" $DIR/out | grep -v "^ \\|^-\\|^(\\|^$" ; exit 1; }
  echo "$t: проверок пройдено $(grep -c "NOTICE:  ok" $DIR/out)"
done
