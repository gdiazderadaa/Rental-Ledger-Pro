# Outlook reservation import and WhatsApp notifications

This feature is developed on `feat/outlook-reservations-whatsapp`. It is intentionally isolated from production configuration.

## Product behaviour

- Connect a dedicated Microsoft Entra application using delegated Microsoft Graph access.
- Read reservation emails from the connected Outlook mailbox; never send, move, or delete mailbox messages.
- Support Airbnb, Booking.com and Vrbo through independent parsers.
- Process trustworthy messages automatically. Put unknown formats, missing identifiers, ambiguous changes and conflicting events into a review queue.
- Deduplicate by platform + external reservation ID. A message ID is also recorded so the same email cannot be processed twice.
- Treat a modification request as pending; only apply a confirmed change. Apply cancellations only when the source message clearly identifies the reservation.
- Preserve existing reservation financial calculations and cleaning behaviour. Import must reuse the same business logic as manual reservation creation.

## Manual historical import

Settings > Integrations must provide a manual import action with:
- Inclusive received-date range and platform filters.
- Dry-run preview showing new, changed, duplicate and review-required messages.
- Explicit import action; historical import must never silently overwrite records.
- Progress, last scanned date and per-message outcomes.
- Repeatability: re-running a range cannot create duplicate reservations or duplicate notifications.

Historical import must default to WhatsApp notifications disabled. The user may explicitly opt in before starting.

## WhatsApp notifications

Use a separate Meta WhatsApp Business Cloud API app and phone-number ID. Do not reuse credentials or webhook configuration from another project.

Recipients are individually configurable. Each has enabled state and independent preferences for new, modified and cancelled events, plus platform filters. Send one direct message per recipient, not a group.

Notifications are emitted only after the reservation transaction succeeds. Use a transactional outbox with idempotency key based on reservation + event version + recipient. Persist provider message IDs and delivery status; retry transient errors with bounded exponential backoff.

Meta-approved templates are required for business-initiated messages outside the customer-service window. Provide separate templates for new, modified and cancelled events.

## Local configuration

Create dedicated development/test apps in Microsoft Entra and Meta. Keep secrets in ignored local `.env`; never commit credentials.

Microsoft configuration: client ID, client secret, redirect URI, token-cache encryption key.
Meta configuration: Graph API version, WhatsApp phone-number ID, access token, webhook verify token, app secret.
Use a disposable local PostgreSQL database and apply the feature migration before starting the API.

Use Meta's test recipient allow-list. Do not configure production recipients or deploy this branch to Render/Vercel until local end-to-end tests pass.

## Acceptance tests

1. OAuth connect, callback, refresh/re-authorisation and disconnect.
2. Graph webhook validation challenge and clientState verification.
3. Manual scan finds historical messages in the selected inclusive date range.
4. Re-running the same range creates no duplicate reservation or notification.
5. New reservation, confirmed modification and cancellation update the correct reservation.
6. Modification-request emails do not mutate a reservation until confirmed.
7. Unknown or conflicting emails appear in review and do not mutate reservations.
8. Multiple recipients receive only enabled event/platform types.
9. WhatsApp failures retry; permanent failures appear in delivery history.
10. Historical import defaults to notifications disabled and cannot accidentally target production.

## Safety boundaries

- Never deploy or alter production environment variables as part of local feature work.
- Never run historical import against production while testing.
- Never infer cancellation or financial amounts from incomplete emails.
- Never let an older email overwrite a newer confirmed reservation event.
