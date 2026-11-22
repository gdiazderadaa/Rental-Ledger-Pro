# Implementation status — feature branch

This branch contains a partial implementation. It has not been built, typechecked, migrated against a disposable database, or exercised end-to-end in this environment. Do not treat it as complete or deploy it to production.

## Added

- External reservation identifiers and sync metadata in the reservation schema and SQL migrations.
- Microsoft delegated OAuth start/callback/disconnect with encrypted token persistence.
- Graph mailbox date-range scan and manual historical preview/import UI.
- Initial provider parsing based on real Outlook samples: Airbnb host confirmation, Airbnb itinerary-update notice, and Booking.com cancellation. Airbnb confirmation parsing extracts the `Total (EUR)` in the `Guest paid` section rather than the host payout. The canonical `calculateReceivedAmount()` and accounting/cleaning helpers are reused.
- Existing reservation create/update routes enqueue WhatsApp notification events.
- Recipient management endpoints and basic Settings UI, test-template send endpoint, WhatsApp delivery-status webhook and Meta signature verification.
- Graph webhook validation/notification receipt endpoints and subscription creation endpoint.
- Local/Vercel configuration guide in OUTLOOK-WHATSAPP-SETUP.md.

## Still incomplete — do not enable automatic operation

- Graph webhook jobs are persisted, but there is no complete durable worker to fetch/process those jobs, no missed-notification delta reconciliation, and no subscription-renewal scheduler.
- WhatsApp outbox delivery is only manually triggerable; the Vercel-compatible scheduled worker, atomic job claiming, delivery retries and cron authentication are not complete.
- Provider parsing is not complete: Airbnb modification emails in the mailbox contain no changed itinerary details and must stay in review; Booking.com new reservation/modified messages need real fixtures; no Vrbo reservation lifecycle email was found in the connected mailbox, so Vrbo parsing is unverified.
- The Settings UI does not yet expose all recipient notification/platform preferences or subscription health controls.
- Historical import writes are not fully transactional. A concurrency-safe idempotency guarantee and stale-event handling need tests.
- No automated unit/integration/e2e tests or successful Vercel build has been run.
- The raw SQL migrations need to be applied to a disposable test database and reconciled with the project's Drizzle migration workflow.

## Safety

- Use a separate local/test database.
- Keep `INTEGRATION_IMPORT_ALLOW_NOTIFICATIONS=false` for historical imports.
- Do not enable Graph subscriptions or Meta production webhooks until the missing workers and provider parsers are implemented and tested.
- Never deploy this branch to the live Vercel projects or merge it to master in its current state.
