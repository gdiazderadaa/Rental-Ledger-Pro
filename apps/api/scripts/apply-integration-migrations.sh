#!/usr/bin/env bash
set -euo pipefail

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "DATABASE_URL must point to a disposable local/test PostgreSQL database." >&2
  exit 1
fi

for migration in \
  lib/db/drizzle/20261119_reconcile_quarterly_recurring.sql \
  lib/db/drizzle/20261120_reconcile_reservation_baseline.sql \
  lib/db/drizzle/20261121_reconcile_platform_commission_config.sql \
  lib/db/drizzle/20261122_outlook_integrations.sql \
  lib/db/drizzle/20261122_add_vrbo_guest_service_fee.sql \
  lib/db/drizzle/20261123_integration_jobs.sql \
  lib/db/drizzle/20261125_integration_worker_recovery.sql \
  lib/db/drizzle/20261126_web_push_notifications.sql \
  lib/db/drizzle/20261127_gmail_sync_state.sql
do
  echo "Applying ${migration}"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$migration"
done
