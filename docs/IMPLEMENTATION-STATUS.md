# Implementation status — San Ignacio 2

This implementation uses Gmail exclusively to detect reservation-related emails from Airbnb, Booking.com and Vrbo.

## Email imports

- A dedicated **Imports** section is available in the main navigation.
- Gmail OAuth connection and account status.
- Incremental synchronisation through the Gmail History API, with limited recovery when Gmail expires the history cursor.
- Duplicate detection by message ID and reservation identity.
- Automatic import of complete messages. Incomplete emails, Booking.com requests and ambiguous changes or cancellations are sent to the Review queue.
- Manual review to complete details, create or update a reservation, or ignore an email.
- History of processed, pending and ignored messages.
- Manual synchronisation and historical email scanning/import.

## Scheduled synchronisation

The Vercel project uses the Hobby plan, which does not support a Vercel Cron job running every five minutes. The API endpoint is protected by `CRON_SECRET`:

```http
GET https://<API-PREVIEW>/api/integrations/cron
Authorization: Bearer <CRON_SECRET>
```

Call this endpoint every five minutes using an external scheduler. Configure the scheduler to target the API Preview alias, never the Production domain. You can also test the endpoint manually from **Imports** by selecting **Sync now**.

## Required Preview API environment variables

- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `GOOGLE_REDIRECT_URI` — must exactly match the authorised callback configured in Google
- `GOOGLE_TOKEN_ENCRYPTION_KEY` — stable base64-encoded 32-byte key
- `CRON_SECRET`
- `INTEGRATION_IMPORT_ENABLED=true`
- `INTEGRATION_IMPORT_ALLOW_NOTIFICATIONS=true` — only if push notifications should be sent when reservations are imported

Gmail tables are initialised through database migrations. Auxiliary state tables are created idempotently.

## Data retention

Shared message persistence is used only for messages imported from Gmail. Alternative email-provider components and migrations are not included.

## Pre-production verification

- Connect the test Gmail account.
- Select **Sync now** and confirm that complete reservations are created while exceptions are sent to the Review queue.
- Verify Booking.com request and confirmation handling, including protection against ambiguous matching.
- Verify duplicate detection, reservation modifications and cancellations.
- Configure the external scheduler and verify a real execution every five minutes.
- Verify push notifications and deep links.
- Do not promote to Production until real emails from all three platforms have been validated.
