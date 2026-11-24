# Implementation status — feature branch

This branch contains the Outlook reservation import and WhatsApp notification implementation. It is still a feature branch for local validation; do not deploy it as production-ready.

## Implemented

- Microsoft Graph delegated OAuth with encrypted token storage, webhook validation, 48-hour subscription creation/renewal, queued jobs and Inbox delta reconciliation.
- Historical email preview/import for Airbnb, Booking.com and Vrbo.
- Airbnb guest-paid total is parsed only from the `Guest paid` section; the host payout is never used. The parser extracts the guest-paid total only. Existing platform commission configuration is applied by Rental Ledger Pro.
- Booking.com request emails are not treated as bookings. They are persisted as review/pending evidence, without creating a reservation or enqueueing WhatsApp. A later confirmation is matched to the pending request by check-in date where unique; missing guest name, checkout or guest-paid total remains in review.
- Booking.com confirmation reference and check-in can be read from the subject. The confirmation sample currently lacks guest name, checkout and total paid, so those fields must be completed in the review editor before import.
- Vrbo confirmation parsing supports the real Spanish email structure: reservation code `HA-...`, guest name, date range, party composition and **Total del pago del viajero**. It deliberately excludes reservation amount and estimated host payout.
- Manual review queue supports editing guest name, dates, guest-paid amount, guest count and children count, then reprocessing the email. Historical reprocessing does not send WhatsApp.
- External reservation identity, duplicate/stale message protection and linking of exact-match manual reservations.
- Import calculation reuses `calculateReceivedAmount()`, configured commission settings, accounting-date logic and cleaning-price lookup. It does not apply platform commission twice.
- Existing cleaning records are kept aligned with modified checkout dates; custom cleaning prices are preserved.
- WhatsApp recipient management, explicit consent, event preferences, individual Spanish templates (`reserva_nueva`, `reserva_modificada`, `reserva_cancelada`), durable outbox, retry/recovery and delivery-status webhook.
- Gmail manual import now queues the matching new/modified/cancelled notification only after a successful import/reprocess and only when `INTEGRATION_IMPORT_ALLOW_NOTIFICATIONS=true`.
- The reservation outbox now obeys `META_WHATSAPP_MODE`: `test` uses only `META_WHATSAPP_TEST_ACCESS_TOKEN` and `META_WHATSAPP_TEST_PHONE_NUMBER_ID`, and fails closed rather than using Business credentials. Preview is configured for test mode and `es_ES`.
- Added six unit tests for template names/parameter order, Spanish formatting, test sender isolation and unsupported events. Run with `pnpm --filter api test:whatsapp`.
- Vercel cron worker and local setup documentation.

## Database state

Aiven development database: `rental-admin-dev` in project `rental-admin`, database `defaultdb`. Schema comparison found missing earlier baseline migrations: `booking_date`, `status`, `guest_paid_amount`, `platform_commission_config`, and quarterly recurring-expense support (`recurring_frequency` enum and monthly/quarterly/annual check).

- Reconciled those baseline columns/table/enum/check constraint in development only, preserving existing reservation data and commission rows.
- Seeded missing platform commission rows from production's current configuration; existing rows were not overwritten.
- Applied all four Outlook/WhatsApp integration migrations to development only.
- Compared all 116 existing-table column definitions against production: every production column matches; development has only the four expected Outlook sync columns extra.
- Compared base-table indexes: all production indexes match; development has the expected external-reservation unique index extra.
- Constraint comparison confirmed matching business constraints; generated PostgreSQL NOT NULL constraint names differ due to table recreation/fork history.
- Production was queried read-only and not modified.
- The local migration script now includes an idempotent baseline reconciliation migration before the integration migrations.

## Validation and remaining work

- GitHub Actions build checks passed on commit `f223ad0` (DB package check, API build, frontend typecheck and frontend build). The final parser adjustment after that run is being checked separately.
- Real Booking.com confirmation email is structurally sparse; use review editor to supply missing guest/date/guest-paid values until a richer template sample exists.
- Full end-to-end sends through the Meta public test number still require the three Spanish templates to be approved in the WABA attached to that test sender, plus an allow-listed test recipient.
- Gmail import is currently manual (Preview/Import). A newly arriving Gmail message does not yet trigger automatic processing; Gmail watch/polling must be added separately. Outlook has its own Graph webhook/cron processing.
- Run the unit suite with `pnpm --filter api test`; full E2E with Gmail and Meta is still required.
- The Vercel deployment pipeline previously hit deployment rate limits; no current Preview deployment is guaranteed.
- Do not enable historical WhatsApp sends, create live provider subscriptions or deploy to production until local end-to-end checks pass.
