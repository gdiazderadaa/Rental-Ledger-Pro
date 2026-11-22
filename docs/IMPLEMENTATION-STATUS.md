# Implementation status — feature branch

This branch contains an initial implementation scaffold, not a production-ready integration.

## Implemented in code

- Dedicated feature branch and integration design documentation.
- SQL migration for external reservation identity, Outlook integration state, email processing records, WhatsApp recipients and notification outbox.
- Microsoft delegated OAuth start/callback/disconnect endpoints with encrypted token storage.
- Microsoft Graph mailbox date-range scan and a manual preview/import API.
- Conservative email parser that routes incomplete/ambiguous messages to review instead of guessing.
- WhatsApp recipient create/list/update/delete API, test-template send endpoint and an outbox send endpoint.
- Settings UI for Outlook connection, historical import preview/selection and WhatsApp recipients.

## Not implemented / not verified — do not deploy

- Provider-specific, tested parsers for real Airbnb, Booking.com and Vrbo formats. The current parser only recognises a narrow ISO-date / EUR pattern and will send many real messages to review.
- Applying confirmed reservation modifications and cancellations to existing reservations.
- Automatic Graph subscriptions, webhook notification processing, delta reconciliation and subscription renewal. Import is manual only.
- Wiring notification outbox events into every reservation create/update/cancel path.
- Reliable scheduled outbox delivery, delivery-status webhook handling and bounded retry worker.
- Per-recipient preference editing in the UI.
- Transactional import writes and comprehensive concurrency/idempotency tests.
- Local build, typecheck, migration, integration or end-to-end tests.

The branch is a work in progress. Do not point a production database at this migration, enable the historical import in production, or deploy this code to the live Vercel/Render projects until the missing work and tests are complete.
