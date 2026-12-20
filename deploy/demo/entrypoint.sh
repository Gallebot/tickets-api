#!/bin/sh
set -eu

if [ "${DEMO_MODE:-0}" != 1 ]; then
  exec node dist/server.js
fi

demo_dir=$(mktemp -d /tmp/tickets-demo.XXXXXXXX)
pgdata="$demo_dir/data"
export DEMO_DATABASE_SOCKET="$demo_dir/socket"
api_pid=

cleanup() {
  if [ -n "$api_pid" ]; then
    kill -TERM "$api_pid" 2>/dev/null || true
    wait "$api_pid" || true
  fi
  if pg_ctl -D "$pgdata" status >/dev/null 2>&1; then
    pg_ctl -D "$pgdata" -m fast -w stop || return
  fi
  rm -rf -- "$demo_dir"
}

trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

mkdir -m 700 "$DEMO_DATABASE_SOCKET"
initdb -D "$pgdata" -U node --auth-local=peer --auth-host=reject --encoding=UTF8 --no-locale
pg_ctl -D "$pgdata" -w start -o "-h '' -k '$DEMO_DATABASE_SOCKET' -p 5432 \
  -c shared_buffers=16MB -c max_connections=12 -c work_mem=1MB -c maintenance_work_mem=16MB"
createdb -h "$DEMO_DATABASE_SOCKET" -p 5432 -U node tickets_demo

node dist/server.js &
api_pid=$!
wait "$api_pid"
