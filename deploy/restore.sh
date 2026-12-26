#!/bin/sh
# Puts a backup back into the running stack (docs/deploy.md, section 7).
#
#   deploy/restore.sh deploy/backups/legacrypt-2026-12-04T210000Z.dump.age
#
# Asks for the private key. It is used for this one restore, in memory, and
# written nowhere.
#
# The API is stopped first: it keeps every record in memory and would write
# its own state back over the restored one. It starts again whether or not
# this worked; if it did not, the database is as it was.
set -eu
[ $# -eq 1 ] || { echo "Usage: $0 deploy/backups/<file>.dump.age" >&2; exit 2; }
[ -f "$1" ] || { echo "No such backup: $1" >&2; exit 1; }
file="$(realpath "$1")"
cd "$(dirname "$0")"
[ "$file" = "$(realpath backups)/$(basename "$file")" ] || { echo "Copy the backup into $(pwd)/backups first." >&2; exit 1; }

if [ -t 0 ]; then
  trap 'stty echo' EXIT INT TERM
  stty -echo
  printf 'Paste the private key (AGE-SECRET-KEY-1...) and press Enter. It will not show: '
  read -r key
  stty echo
  trap - EXIT INT TERM
  echo
else
  key="$(cat)"
fi

docker compose stop api
trap 'docker compose start api' EXIT
printf '%s\n' "$key" | docker compose run --rm -T backup restore "$(basename "$file")"
echo "Restored $1. Check: curl -s http://127.0.0.1:${API_LOCAL_PORT:-3100}/api/health"
