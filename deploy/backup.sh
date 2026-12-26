#!/bin/bash
# Encrypted database backups, run by the `backup` service in docker-compose.yml.
#
#   backup.sh                  one now, then one every day at BACKUP_HOUR (UTC)
#   backup.sh now              one now, and stop
#   backup.sh restore <file>   put a backup back; reads the private key from
#                              its input (deploy/restore.sh does this)
#
# Each backup is locked with BACKUP_PUBLIC_KEY as it is made: pg_dump writes
# into age, and only the locked file reaches the disk. This server does not
# have the private key, so nobody who gets into it can read its backups.
# Without a working public key nothing is written, and this stops with an error.
set -euo pipefail
: "${KEEP_DAYS:=14}"
: "${BACKUP_HOUR:=21}"
: "${BACKUP_DIR:=/backups}"

fail() {
  echo "[backup] FAILED: $*" >&2
  exit 1
}

check_key() {
  case "${BACKUP_PUBLIC_KEY:-}" in
    "") fail "BACKUP_PUBLIC_KEY is not set, so no backup was made. See docs/deploy.md, section 7." ;;
    *AGE-SECRET-KEY-*) fail "BACKUP_PUBLIC_KEY holds the PRIVATE key. Take it off this server, make a new pair, and put the public key (age1...) here." ;;
  esac
  age -r "$BACKUP_PUBLIC_KEY" < /dev/null > /dev/null 2>&1 || fail "BACKUP_PUBLIC_KEY is not a public key (age1...), so no backup was made."
}

backup() {
  local file="$BACKUP_DIR/legacrypt-$(date -u +%Y-%m-%dT%H%M%SZ).dump.age"
  if ! { pg_dump --format=custom | age -r "$BACKUP_PUBLIC_KEY" > "$file.partial" && mv "$file.partial" "$file"; }; then
    rm -f "$file.partial"
    echo "[backup] FAILED: no backup was made" >&2
    return 1
  fi
  echo "[backup] wrote $file ($(du -h "$file" | cut -f1))"
  # Only after a good one, so that failing backups never use up the old ones.
  find "$BACKUP_DIR" \( -name 'legacrypt-*.dump.age' -o -name 'legacrypt-*.partial' -o -name 'legacrypt-*.dump' \) -mtime +"$KEEP_DAYS" -delete
}

restore() {
  local file="$BACKUP_DIR/$1" key
  [ -f "$file" ] || fail "there is no backup called $1."
  # The rest of the key file may be pasted with it.
  key="$(grep -o 'AGE-SECRET-KEY-1[0-9A-Z]*' | head -n 1)" || fail "that is not a private key. It starts with AGE-SECRET-KEY-1. Nothing was changed."
  open_it() { age --decrypt -i <(printf '%s\n' "$key") "$file"; }
  # Read to the end first: a wrong key or a damaged file must change nothing.
  open_it | pg_restore --file=/dev/null || fail "this key does not open that backup, or the file is damaged. Nothing was changed."
  # One transaction: all of it, or the database stays as it was.
  open_it | pg_restore --clean --if-exists --no-owner --single-transaction --exit-on-error -d "$PGDATABASE" ||
    fail "the database refused the backup. Nothing was changed."
  echo "[backup] restored $1"
}

case "${1:-}" in
  restore) restore "${2:?which backup?}"; exit ;;
  now) check_key; backup; exit ;;
  "") ;;
  *) fail "unknown command $1" ;;
esac

check_key
until pg_isready -q; do sleep 2; done
if [ -n "$(find "$BACKUP_DIR" -name '*.dump' -print -quit)" ]; then
  echo "[backup] WARNING: there are old backups that are not encrypted (*.dump). Delete them: docs/deploy.md, section 7." >&2
fi
while true; do
  until backup; do
    echo "[backup] trying again in an hour" >&2
    sleep 3600
  done
  now=$(date -u +%s)
  next=$(date -u -d "$(date -u +%F) ${BACKUP_HOUR}:00" +%s)
  if [ "$next" -le "$now" ]; then next=$((next + 86400)); fi
  sleep $((next - now))
done
