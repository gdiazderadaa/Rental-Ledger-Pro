# Outlook and WhatsApp integration — setup notes

> Work in progress. This branch is not yet ready for end-to-end testing or production deployment. See IMPLEMENTATION-STATUS.md before enabling anything.

## Architecture

- The Vite/React frontend is deployed as a Vercel project rooted at `apps/web`.
- The Express API is deployed as a separate Vercel project rooted at `apps/api` and served through `serverless-http`.
- PostgreSQL is external to Vercel. Use a separate local/test database for this branch.
- Microsoft Graph and Meta webhooks require a publicly reachable HTTPS API URL. For local testing, expose the local API through a secure tunnel (for example, Cloudflare Tunnel or ngrok). A localhost URL alone cannot receive provider webhooks.

## API environment variables

Set these on the API process only. Do not expose secrets through `VITE_*` variables.

### Microsoft identity / Graph

- `MS_TENANT_ID=common` for a personal Microsoft account, unless using a specific tenant.
- `MS_CLIENT_ID`: application (client) ID from the Entra app registration.
- `MS_CLIENT_SECRET`: client secret value.
- `MS_REDIRECT_URI`: exact callback URL, `https://<api-host>/api/integrations/outlook/callback`.
- `MS_TOKEN_ENCRYPTION_KEY`: base64-encoded 32-byte key. Generate with `openssl rand -base64 32`.
- `API_PUBLIC_URL`: public API origin, without a trailing slash.
- `CRON_SECRET`: long random secret used to authenticate the Vercel scheduled worker.

The Entra app needs delegated Microsoft Graph permission `Mail.Read` and `offline_access` (plus `User.Read` for mailbox identity). Grant consent. No mail-send permission is required.

### Meta WhatsApp Cloud API

- `META_APP_SECRET`: Meta app secret, used to validate webhook signatures.
- `META_WHATSAPP_VERIFY_TOKEN`: random secret string configured identically in the Meta webhook setup.
- `META_WHATSAPP_ACCESS_TOKEN`: access token with WhatsApp messaging permissions.
- `META_WHATSAPP_PHONE_NUMBER_ID`: phone number ID, not the visible phone number.
- `META_GRAPH_API_VERSION`: supported Graph API version, e.g. the current version shown by Meta.
- `META_WHATSAPP_MODE=business` by default. Set to `test` only when using Meta's public test phone number.
- `META_WHATSAPP_TEST_TEMPLATE`: required in business mode; set it to a template approved for the configured Business phone number. The API deliberately refuses to default to `hello_world` in business mode.
- `META_WHATSAPP_TEST_TEMPLATE_LANGUAGE=en_GB` or the exact language code approved for that test template.
- `META_WHATSAPP_TEST_TEMPLATE_PARAMETERS=[]`: optional JSON array of text values matching the test template's body placeholders, in order.
- `META_WHATSAPP_TEMPLATE_LANGUAGE=en_GB`: language used by reservation-notification templates.

The reservation outbox uses the selected sender from `META_WHATSAPP_MODE`. In `test` mode it uses only `META_WHATSAPP_TEST_ACCESS_TOKEN` and `META_WHATSAPP_TEST_PHONE_NUMBER_ID`; it never falls back to the Spanish Business sender. In `business` mode it uses only the Business credentials. The notification templates are `reserva_nueva` (5 body parameters: platform, check-in, check-out, guest count, guest-paid total), `reserva_modificada` (same 5 parameters), and `reserva_cancelada` (4 parameters: platform, check-in, check-out, guest count), all in `es_ES`. The manual **Enviar prueba** action remains a separate `hello_world` check using `META_WHATSAPP_TEST_TEMPLATE` and `META_WHATSAPP_TEST_TEMPLATE_PARAMETERS`.

Important: WhatsApp templates belong to a WhatsApp Business Account (WABA), not merely to the Meta app. The three Spanish templates must also exist and be approved in the WABA attached to the public test sender. Templates created only in the Spanish Business WABA are not automatically available to the public test number.

## Frontend environment

For local development, set `VITE_API_BASE_URL` to the local API origin (for example `http://localhost:3000`). For Vercel Preview, set it to the Preview API origin. It is a public URL, not a secret.

## Gmail import and notification testing

The Gmail integration currently reads existing mailbox messages when the user runs **Preview** and then **Import** from Settings. This is a manual historical import, not a real-time Gmail push trigger. It is sufficient to test the full import-to-outbox path without waiting for a new booking email:

1. Connect the test Gmail mailbox in Rental Ledger.
2. In Settings > Integrations, choose a date range containing a genuine Airbnb, Booking.com or Vrbo reservation email.
3. Run Preview and inspect the parsed reservation details. Only messages marked ready can be imported directly; incomplete messages stay in review.
4. Set `INTEGRATION_IMPORT_ALLOW_NOTIFICATIONS=true` on this Preview branch only after the Meta test sender is configured and its three Spanish templates are approved.
5. Import one selected ready message. The reservation is saved first, then its WhatsApp notification is queued for enabled internal recipients.
6. Run the WhatsApp outbox worker (or wait for the Preview cron) and check the recipient's test WhatsApp.

Re-running an already processed email must not create another reservation or notification. Booking.com confirmations may need completion in the review editor because some confirmation emails do not contain the guest name, checkout date or total paid.

For a genuinely automatic notification when a new Gmail message arrives, a separate Gmail polling/watch processor is still required. The current Gmail code does not subscribe to Gmail push notifications or poll the inbox from the cron worker. Do not assume that merely receiving an email will trigger a WhatsApp message yet.

## Local-only safety switches

- `INTEGRATION_IMPORT_ENABLED=true` enables historical import.
- `INTEGRATION_IMPORT_ALLOW_NOTIFICATIONS=false` keeps historical imports from queuing WhatsApp messages by default. Turn it on only for a deliberate Preview test.
- The outbox uses `META_WHATSAPP_MODE=test` and the test sender credentials in test mode; it does not fall back to the Spanish Business number.
- Use a dedicated local/test PostgreSQL database and a test WhatsApp recipient.
- Do not enable either import switch on production until parser fixtures, migrations, and idempotency tests have passed.

## Provider webhook URLs

- Microsoft Graph: `https://<api-host>/api/integrations/outlook/webhook`
- Meta WhatsApp: `https://<api-host>/api/integrations/whatsapp/webhook`

Graph webhook validation and notification receipt endpoints, Graph subscription renewal, Inbox delta reconciliation, durable email job processing, and the WhatsApp outbox worker are present in the branch. They have not yet been verified in a live end-to-end test. Vercel Cron calls `/api/integrations/cron` every five minutes and must send `Authorization: Bearer <CRON_SECRET>`. The cron frequency may require a Vercel plan that supports it.

## Important parser behaviour

- Airbnb host confirmation messages include a distinct `Guest paid` section and a `Total (EUR)` line. The parser must use that total, not the host payout or the room-only line.
- Airbnb's `Reservation updated` email in the connected mailbox only says the itinerary was updated; it does not contain the new dates or guest-paid total. That message must remain in review until a supported authoritative data source is added.
- Booking.com cancellation messages contain the reservation number and guest name and can be matched to an existing reservation.
- No actual Vrbo reservation confirmation/cancellation email was found in the connected mailbox during this inspection. Do not enable automatic Vrbo processing until a real fixture has been added and tested.
