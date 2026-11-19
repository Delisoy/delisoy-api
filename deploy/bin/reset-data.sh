#!/bin/sh
# Clears all transactions before the bazaar: orders, their items, payment screenshots, loyalty points
# and order entries in the audit log. Keeps accounts (staff and members), sessions, products,
# categories, vouchers, event settings (QRIS, date) and the database structure.
# Order numbers start again from their first value (A013).
# A full backup is taken first: backups/before-reset-<time>.sql.gz (restore with bin/restore-db.sh).
set -eu
cd /opt/delisoy
if [ "${1:-}" != "--yes" ]; then
  echo "This deletes ALL orders, payment screenshots and order history."
  echo "Run again with --yes to continue:  $0 --yes"
  exit 1
fi

stamp=$(date +%Y%m%d-%H%M)
docker compose exec -T db pg_dump -U delisoy -d delisoy --clean --if-exists --no-owner < /dev/null \
  | gzip > "backups/before-reset-$stamp.sql.gz"
echo "backup: backups/before-reset-$stamp.sql.gz"

docker compose exec -T db psql -U delisoy -d delisoy -v ON_ERROR_STOP=1 -q <<'SQL'
BEGIN;
TRUNCATE order_items, reward_grants, orders, loyalty, customers;
-- Order actions are logged as "DL-…: …" or "A013: …"; other staff actions stay.
DELETE FROM audit_events WHERE text ~ '^(DL-[0-9A-Z]+|A[0-9]{3})\M';
ALTER SEQUENCE queue_number_seq RESTART;
ALTER SEQUENCE order_number_seq RESTART;
COMMIT;
SQL

proofs=$(docker volume inspect -f '{{.Mountpoint}}' delisoy_proofs 2>/dev/null || true)
[ -n "$proofs" ] && find "$proofs" -mindepth 1 -delete
rm -rf backups/proofs

docker compose exec -T db psql -U delisoy -d delisoy -At < /dev/null -c "
  SELECT 'orders: ' || count(*) FROM orders
  UNION ALL SELECT 'accounts kept: ' || count(*) FROM accounts
  UNION ALL SELECT 'audit entries kept: ' || count(*) FROM audit_events
  UNION ALL SELECT 'next order number: A' || lpad(start_value::text, 3, '0') FROM pg_sequences WHERE sequencename = 'queue_number_seq'"
echo "reset done"
