# Local integration testing

> Use a disposable local/test PostgreSQL database and test provider accounts. Do not point this script at production.

## 1. Get the branch

```bash
git fetch origin
git checkout feat/outlook-reservations-whatsapp
pnpm install
```

## 2. Configure local environment

Copy `apps/api/.env.integrations.example` into the repository-root `.env` and add the application's normal database variables (`DATABASE_URL` and required DB SSL variables).

```env
INTEGRATION_IMPORT_ENABLED=true
INTEGRATION_IMPORT_ALLOW_NOTIFICATIONS=false
```

Set `MS_REDIRECT_URI=http://localhost:3000/api/integrations/outlook/callback`, `WEB_APP_URL=http://localhost:5173`, and generate `MS_TOKEN_ENCRYPTION_KEY` with `openssl rand -base64 32`.

## 3. Create a disposable database and apply migrations

```bash
bash apps/api/scripts/apply-integration-migrations.sh
```

The script first reconciles quarterly recurring-expense support, missing reservation baseline columns, and the missing `platform_commission_config` table idempotently, then applies the four integration migrations. The database must already contain the application's base schema, including `reservations`, `guest_paid_amount`, and the expense-management tables. Never use this script against production.

## 4. Start the app

Terminal 1:

```bash
pnpm --filter api dev
```

Terminal 2: set `VITE_API_BASE_URL=http://localhost:3000` in the web app's local environment, then:

```bash
pnpm --filter web dev
```

Open `http://localhost:5173`.

## 5. Expose the API for provider webhooks

Microsoft Graph and Meta cannot call localhost. Start an HTTPS tunnel to port 3000 (Cloudflare Tunnel or ngrok), set `API_PUBLIC_URL` to that HTTPS origin in the API environment, and restart the API. Keep the OAuth redirect URI on localhost for local browser login.

## 6. Connect Outlook and test parsing

Create a Microsoft Entra app with delegated `Mail.Read`, `offline_access`, and `User.Read` permissions. Add the exact local redirect URI. Set `MS_CLIENT_ID` and `MS_CLIENT_SECRET`, then connect Outlook in Settings.

Recommended checks:

- Airbnb confirmation: parser must use `Guest paid → Total (EUR)`, not `Host payout`.
- Airbnb update without changed itinerary/price: must enter review.
- Booking.com `New booking request`: must remain review/pending evidence; it must not create a reservation or notification.
- Booking.com confirmation: link to a unique pending request by check-in; if guest name, checkout or guest-paid total are missing, complete them in the review editor and reprocess.
- Vrbo Spanish confirmation: verify code `HA-...`, date range, guest/children count and `Total del pago del viajero`; do not use `Importe de la reserva` or `Pago estimado`.
- Verify an exact-match manual reservation is linked instead of duplicated.
- Verify changing checkout updates an existing linked cleaning date while preserving custom price and payment state.

Review entries with an external reservation ID can be corrected in Settings and reprocessed. This path intentionally does not send historical WhatsApp notifications.

## 7. Configure WhatsApp test mode

Create a separate Meta app with WhatsApp Cloud API. Set app secret, verify token, access token, phone-number ID and Graph API version. Configure webhook URL as `API_PUBLIC_URL + /api/integrations/whatsapp/webhook` and subscribe to message status updates.

Create approved templates `reservation_new`, `reservation_modified`, and `reservation_cancelled`, each with five body placeholders: guest name, check-in, check-out, guest-paid total and booking reference. Add a test recipient in Settings and confirm opt-in before sending the `hello_world` test.

## 8. Run the worker locally

Vercel Cron does not run on a local process. Trigger the worker manually:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/integrations/cron
```

Keep `INTEGRATION_IMPORT_ALLOW_NOTIFICATIONS=false` while validating historical import. Live notifications require explicit consent and approved Meta templates.
