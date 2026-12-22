#!/bin/sh
# Restores a backup into the running stack (docs/deploy.md, "Restore").
#
#   deploy/restore.sh deploy/backups/legacrypt-2026-12-04T210000Z.dump
#
# The API is stopped first: it keeps every record in memory and would write
# its own state back over the restored one.
set -eu
cd "$(dirname "$0")"
dump="$(realpath "$1")"
[ -f "$dump" ] || { echo "No such backup: $1" >&2; exit 1; }

docker compose stop api
docker compose exec -T db sh -c 'pg_restore --clean --if-exists --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$dump"
docker compose start api
echo "Restored $1. Check: curl -s http://127.0.0.1:${API_LOCAL_PORT:-3100}/api/health"
