#!/bin/sh
# Nightly database backup, run by the `backup` service in docker-compose.yml.
#
# Once at start, then every day at BACKUP_HOUR (UTC): a pg_dump in custom
# format to /backups, keeping KEEP_DAYS days. Restore with deploy/restore.sh.
set -eu
: "${KEEP_DAYS:=14}"
: "${BACKUP_HOUR:=21}"

backup() {
  file="/backups/legacrypt-$(date -u +%Y-%m-%dT%H%M%SZ).dump"
  if pg_dump --format=custom --file="$file.partial"; then
    mv "$file.partial" "$file"
    echo "[backup] wrote $file ($(du -h "$file" | cut -f1))"
  else
    rm -f "$file.partial"
    echo "[backup] FAILED" >&2
  fi
  find /backups -name 'legacrypt-*.dump' -mtime +"$KEEP_DAYS" -delete
}

until pg_isready -q; do sleep 2; done
backup
while true; do
  now=$(date -u +%s)
  next=$(date -u -d "$(date -u +%F) ${BACKUP_HOUR}:00" +%s)
  [ "$next" -le "$now" ] && next=$((next + 86400))
  sleep $((next - now))
  backup
done
