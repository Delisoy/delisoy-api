#!/bin/sh
# Database snapshot every 15 minutes (cron); keeps 3 days. Restore with bin/restore-db.sh <file>.
set -eu
cd /opt/delisoy
mkdir -p backups
file="backups/delisoy-$(date +%Y%m%d-%H%M).sql.gz"
docker compose exec -T db pg_dump -U delisoy -d delisoy --clean --if-exists --no-owner < /dev/null | gzip > "$file.tmp"
mv "$file.tmp" "$file"
find backups -name 'delisoy-*.sql.gz' -mmin +4320 -delete
# Payment screenshots: copy new files only (never overwrites, keeps replaced ones too).
proofs=$(docker volume inspect -f '{{.Mountpoint}}' delisoy_proofs 2>/dev/null || true)
if [ -n "$proofs" ] && [ -d "$proofs" ]; then
  mkdir -p backups/proofs
  cp -an "$proofs"/. backups/proofs/ 2>/dev/null || true
fi
