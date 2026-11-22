# Implementation status — feature branch

This branch contains a substantial integration implementation, but it is not yet ready for an end-to-end test or production deployment. No build, typecheck, migration against a disposable database, or live webhook test has been run from this environment.

## Added to the branch

- External reservation IDs and sync metadata in Drizzle schema plus SQL migrations.
- Microsoft delegated OAuth start/callback/disconnect with encrypted token persistence.
- Manual historical mailbox scan, preview, selection and import UI.
- Real-mail parser work for Airbnb host confirmation emails and Booking.com cancellation emails. Airbnb uses the `Total (EUR)` in the `Guest paid` section, not the host payout. Imported guest-paid totals are passed through the existing `calculateReceivedAmount()` logic; platform commission settings are not duplicated.
- Historical import supports new reservations, updates to an existing external reservation, and cancellations. Event/message deduplication and stale-message checks are present.
- Reservation create/update routes enqueue WhatsApp notification events.
- Recipient CRUD, E.164 validation and explicit opt-in confirmation; the worker rechecks opt-in before sending.
- WhatsApp template sending, retries, delivery-status webhook and Meta webhook signature validation.
- Microsoft Graph webhook validation/notification receipt, subscription creation, renewal, queued job processing and Inbox delta reconciliation for missed notifications.
- Vercel cron configuration for the authenticated integration worker.
- Settings UI for Outlook connection, subscription activation, historical import and recipient management.
- Setup notes in OUTLOOK-WHATSAPP-SETUP.md.

## Remaining blockers — do not deploy as production-ready

- **Provider coverage is incomplete.** The mailbox contained an Airbnb confirmation and update, plus Booking.com cancellations. The Airbnb update email only says the itinerary has changed; it contains no new dates or guest-paid total, so it is deliberately sent to review. No actual Booking.com new-reservation email or Vrbo reservation lifecycle email was available as a fixture. Those parsers still need real examples and tests.
- **Exception review is incomplete.** Ambiguous emails are persisted as review records, but the Settings UI does not yet provide a full review queue to correct/approve/reject them.
- **Recipient preferences are only partly surfaced.** The API stores per-event/platform preferences, but the Settings UI currently adds/removes recipients without exposing all those toggles.
- **Cleaning cost for imported future reservations needs verification.** The imported reservation currently defaults its reservation-level cleaningCost to zero; past checkouts can still create a cleaning record through the existing helper, but future cleaning forecasts may therefore need a follow-up correction.
- **Migrations are raw SQL files.** They must be applied in order to a disposable PostgreSQL database and then validated against the Drizzle schema.
- **No successful compile/typecheck or E2E run has been performed.** The Vercel cron frequency may also depend on the Vercel plan.
- **Operational hardening remains.** Test OAuth refresh, webhook retries, Graph subscription expiry, duplicate delivery, Meta template rejections, and serverless timeout recovery before relying on it.

## Safe testing posture

- Use a separate local/test database and a public HTTPS tunnel for local Graph/Meta webhooks.
- Keep `INTEGRATION_IMPORT_ALLOW_NOTIFICATIONS=false` while importing history.
- Do not create production subscriptions or use production Meta credentials yet.
- Do not merge this branch into master or deploy it to the live Vercel projects until the blockers above are resolved.
