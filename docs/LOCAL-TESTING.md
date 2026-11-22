# Local integration testing

> Use only a disposable PostgreSQL database and test provider accounts. Do not use production credentials or data.

## 1. Get the branch

```bash
git fetch origin
git checkout feat/outlook-reservations-whatsapp
pnpm install
```

## 2. Configure local environment

Copy `apps/api/.env.integrations.example` into the repository-root `.env` and add the existing app's normal database variables (`DATABASE_URL`, and any required DB SSL variables). Keep these defaults:

```env
INTEGRATION_IMPORT_ENABLED=true
INTEGRATION_IMPORT_ALLOW_NOTIFICATIONS=false
```

Set `MS_REDIRECT_URI=http://localhost:3000/api/integrations/outlook/callback`, `WEB_APP_URL=http://localhost:5173`, and generate `MS_TOKEN_ENCRYPTION_KEY` with `openssl rand -base64 32`.

## 3. Create a disposable database and apply migrations

```bash
bash apps/api/scripts/apply-integration-migrations.sh
```

The script applies the four SQL migrations in order. The database must already contain the application's existing `reservations` table and base schema.

## 4. Start the app

Terminal 1:
```bash
pnpm --filter api dev
```

Terminal 2:
Set `VITE_API_BASE_URL=http://localhost:3000` in the web app's local environment, then run:
```bash
pnpm --filter web dev
```

Open the Vite URL, normally `http://localhost:5173`.

## 5. Expose the API for provider webhooks

Microsoft Graph and Meta cannot call `localhost`. Start a public HTTPS tunnel to port 3000 (Cloudflare Tunnel or ngrok), set `API_PUBLIC_URL` to that HTTPS origin in the API `.env`, and restart the API. Keep the OAuth redirect URI on localhost for local browser login.

## 6. Connect Outlook

Create a Microsoft Entra app with delegated `Mail.Read`, `offline_access`, and `User.Read` permissions. Add the exact local redirect URI. Set `MS_CLIENT_ID` and `MS_CLIENT_SECRET`, then in Settings connect Outlook and activate the subscription.

Use the historical import preview first. Test an Airbnb confirmation, an Airbnb update (which should enter review because the email contains no changed itinerary details), and Booking.com cancellations. Booking.com new-reservation and Vrbo parsers are not yet verified against real mailbox examples.

## 7. Configure WhatsApp test mode

Create a separate Meta app with WhatsApp Cloud API. Set the app secret, verify token, access token, phone-number ID and Graph API version in the API `.env`. Configure the webhook URL as `API_PUBLIC_URL + /api/integrations/whatsapp/webhook` and subscribe to message status updates.

Create the approved templates `reservation_new`, `reservation_modified`, and `reservation_cancelled`, each with five body placeholders: guest name, check-in, check-out, guest-paid total, and booking reference. Add a test recipient in Settings and confirm opt-in before sending the `hello_world` test.

## 8. Run the worker locally

Vercel Cron does not run on a local process. Trigger the worker manually:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/integrations/cron
```

Keep historical import notifications disabled. The worker sends queued WhatsApp notifications only when recipients have confirmed consent and Meta templates are configured.

## Current limitations

- Airbnb confirmation and Booking.com cancellation formats have initial real-mail parsing support.
- Airbnb itinerary-update emails do not include changed dates or price, so they remain in review.
- Booking.com new reservation and Vrbo reservation lifecycle formats still need real fixtures and parser tests.
- Review items can be listed and marked reviewed, but there is no inline correction/reprocess workflow yet.
- Run this only against the disposable database. The branch has not had a full provider-backed end-to-end test.
