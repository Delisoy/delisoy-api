#!/bin/sh
# Restore a snapshot made by backup.sh: bin/restore-db.sh backups/delisoy-YYYYMMDD-HHMM.sql.gz
set -eu
cd /opt/delisoy
[ -f "${1:-}" ] || { echo "usage: $0 backups/<file>.sql.gz" >&2; exit 1; }
gunzip -c "$1" | docker compose exec -T db psql -U delisoy -d delisoy -v ON_ERROR_STOP=1 -q
echo "restored $1"
