# Local testing — San Ignacio 2

Use a PostgreSQL database and test deployments that are separate from Production.

## 1. Configure the API

Configure `DATABASE_URL`, `AUTH_USER`, `AUTH_PASSWORD`, Gmail OAuth credentials and Web Push variables. Never commit secrets to Git.

Generate P-256 VAPID keys:

```sh
node -e "const {createECDH}=require('node:crypto');const e=createECDH('prime256v1');e.generateKeys();console.log('WEB_PUSH_VAPID_PUBLIC_KEY='+e.getPublicKey().toString('base64url'));console.log('WEB_PUSH_VAPID_PRIVATE_KEY='+e.getPrivateKey().toString('base64url'))"
```

## 2. Apply migrations

```sh
bash apps/api/scripts/apply-integration-migrations.sh
```

Do not run test migrations against the Production database.

## 3. Start the application

```sh
pnpm install
pnpm --filter api dev
pnpm --filter web dev
```

Configure `VITE_API_BASE_URL` so the web app can reach the API. Gmail OAuth and Web Push require HTTPS; localhost is supported for local development.

## 4. Connect Gmail and test imports

1. Open **Imports → Settings**.
2. Connect the Gmail account that receives messages from the booking platforms.
3. Select **Sync now** to run a synchronisation.
4. Confirm that complete confirmation emails automatically create reservations.
5. Confirm that incomplete emails and Booking.com requests appear in the Review queue.
6. Complete the missing details and save the reservation. Check the History and confirm that running synchronisation again does not create a duplicate.

## 5. External scheduler

Vercel Hobby does not support Cron jobs running every five minutes. Configure an external service to call `GET /api/integrations/cron` every five minutes with the header `Authorization: Bearer <CRON_SECRET>`. During testing, use only the API Preview alias.

## 6. Push notifications

1. Open **Settings → Push Notifications — San Ignacio 2**.
2. Generate an invitation and open the link on a mobile device.
3. Grant notification permission and confirm that the device appears in the list.
4. Test a new reservation, a reservation update and a cancellation.
5. Select each notification and confirm that it opens the correct reservation.
