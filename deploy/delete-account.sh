#!/bin/sh
# Deletes one Owner's account, for a request made by email (docs/deploy.md §9).
#
#   deploy/delete-account.sh someone@example.com
#
# The API is stopped for a few seconds: it keeps every record in memory and
# would write the account back. It starts again whether or not this worked.
set -eu
[ $# -eq 1 ] || { echo "Usage: $0 <the account's email address>" >&2; exit 2; }
cd "$(dirname "$0")"

docker compose stop api
trap 'docker compose start api' EXIT
{ printf '%s\n' "SELECT set_config('legacrypt.email', :'email', false) \\g /dev/null"; cat delete-account.sql; } |
  docker compose exec -T db sh -c 'psql -v ON_ERROR_STOP=1 -v email="$1" -U "$POSTGRES_USER" -d "$POSTGRES_DB"' -- "$1"
echo "Deleted the account of $1. Backups that hold it are gone in BACKUP_KEEP_DAYS days."
