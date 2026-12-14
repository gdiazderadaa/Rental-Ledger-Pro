# Rental Ledger Pro

A lightweight monorepo for managing short-term rental operations, reservations, expenses, platform commissions, tax settings and notifications.

## Project structure

- `apps/api/` — Express API with Drizzle ORM and PostgreSQL
- `apps/web/` — React frontend built with Vite
- `lib/` — Shared packages (database, API schemas and clients)

## Requirements

- Node.js 20+
- pnpm 8+
- PostgreSQL

## Installation

1. Clone the repository and open the project root.
2. Install dependencies:

   ```sh
   pnpm install
   ```

## Environment variables

Create an `.env` file in `apps/api/` and configure:

```env
DATABASE_URL=postgres://username:password@host:port/database
PORT=3000
AUTH_USER=admin
AUTH_PASSWORD=replace_with_a_secure_password
```

`PORT` is optional and defaults to `3000`. `AUTH_USER` and `AUTH_PASSWORD` are optional for local development. If they are not set, API authentication is disabled. In a deployed environment, configure authentication and all required secrets through the hosting provider's environment-variable settings. Never commit real credentials or `.env` files.

### Gmail notifications for recurring expenses

The API reuses the Gmail account connected through OAuth to send reminders for recurring expenses. Configure:

```env
EXPENSES_EMAIL_TO=recipient@example.com
WEB_APP_URL=https://your-web-app.example.com
EXPENSES_TIME_ZONE=Europe/Madrid
```

The Gmail OAuth flow requests email-reading and sending permissions (`gmail.readonly` and `gmail.send`). After deploying a version that requires the additional permission, reconnect Gmail and grant the updated access. Emails are sent only for recurring expenses with reminders enabled. If the configuration is missing or Gmail is unavailable, the pending expense is retained and the error is logged so the reminder can be retried from the Expenses section.

### Tax settings

Under **Settings → Taxes**, configure the non-resident income tax (IRNR) and output VAT separately, including the tax label, rate and effective dates.

Reservation taxes are calculated using the amount paid by the guest. If that amount is not available (for example, for historical records), the gross amount is used instead. IRNR defaults to 24% when no rate is configured. Output VAT is calculated only for platform reservations and only when an applicable rate is configured. Reservation amounts are treated as VAT-inclusive.

Deductible input VAT is calculated for each confirmed expense using the rate and deductibility setting recorded in Expenses.

### Platform commissions

Under **Settings → Platform Commissions**, configure the deductions applied to the amount paid by the guest to calculate the gross amount received.

Default values:

- Booking.com: 15% commission, 1.3% payment fee and 21% VAT on those charges
- Airbnb: 15.5%
- Vrbo: 12%

## Development commands

### API

Run these commands from `apps/api/`:

- Build:

  ```sh
  pnpm run build
  ```

- Development (build and run):

  ```sh
  pnpm run dev
  ```

- Production:

  ```sh
  pnpm run build && pnpm start
  ```

The API health endpoint is available at `http://localhost:3000/api/healthz`.

You can also run `pnpm run dev` from `apps/api/`. If path-resolution issues occur, run commands from the monorepo root or review the path aliases and build configuration.

### Web

Run these commands from `apps/web/`:

- Start the development server:

  ```sh
  pnpm run dev
  ```

- Build:

  ```sh
  pnpm run build
  ```

- Preview the production build:

  ```sh
  pnpm run serve
  ```

Shared packages in `lib/` must be built when their source changes. Use the workspace aliases `@workspace/db` and `@workspace/api-zod` when importing shared modules.

## Database migrations

Apply the relevant SQL migrations in `lib/db/drizzle/` before deploying features that depend on them. In particular:

- `20261113_add_expense_management.sql` — expense management
- `20261113_add_guest_paid_amount.sql` — guest-paid reservation amounts
- `20261113_add_platform_commission_config.sql` — platform commission settings
- `20261126_web_push_notifications.sql` — Web Push notifications

Review the migration files and the target environment before applying changes. Do not run test migrations against the production database.

## Deployment

### API on Render

To deploy the API to Render:

1. Create a Web Service connected to this repository.
2. Configure the following commands:
   - Build: `pnpm install && pnpm --filter api run build`
   - Start: `node apps/api/dist/index.mjs`
3. Set the required environment variable:
   - `DATABASE_URL` — PostgreSQL connection string
4. Optionally configure:
   - `AUTH_USER` — Basic Authentication username
   - `AUTH_PASSWORD` — Basic Authentication password

### Web app on Vercel

Create a Vercel project connected to this repository and configure:

- Root Directory: `. ` (repository root; enter `.` in Vercel)
- Install Command: `pnpm install`
- Build Command: `pnpm --filter web run build`
- Output Directory: `apps/web/dist`
- Environment variable: `VITE_API_BASE_URL=https://your-api-service.onrender.com`

To prevent 404 responses when refreshing client-side routes such as `/reservations` and `/settings`:

- If the Web project uses `apps/web` as its Root Directory, `apps/web/vercel.json` is applied automatically.
- If the repository root is used, configure a rewrite in Vercel Project Settings:
  - Source: `/(.*)`
  - Destination: `/`

### Frontend/API communication

- In local development, the web app uses the Vite proxy (`/api` → `http://localhost:3000`).
- In production, the web app uses `VITE_API_BASE_URL` and sends requests to `https://your-api-service.onrender.com/api/...`.

Update `VITE_API_BASE_URL` whenever the API domain changes.

## Web Push notifications

The `feat/web-push-notifications` implementation adds Web Push notifications for Android and iPhone/iPad devices. On iOS 16.4 or later, recipients must add the PWA to their Home Screen and open it from its icon before granting notification permission.

Configure the following API environment variables:

- `WEB_APP_URL` — public PWA URL, used to generate device invitations
- `WEB_PUSH_VAPID_PUBLIC_KEY` and `WEB_PUSH_VAPID_PRIVATE_KEY` — P-256 VAPID keys. Generate a key pair with Node.js:

  ```sh
  node -e "const {createECDH}=require('node:crypto');const e=createECDH('prime256v1');e.generateKeys();console.log('WEB_PUSH_VAPID_PUBLIC_KEY='+e.getPublicKey().toString('base64url'));console.log('WEB_PUSH_VAPID_PRIVATE_KEY='+e.getPrivateKey().toString('base64url'))"
  ```

- `WEB_PUSH_SUBJECT` — VAPID contact address, for example `mailto:admin@example.com`

Apply `lib/db/drizzle/20261126_web_push_notifications.sql` to PostgreSQL before enabling notifications. Under **Settings → Push Notifications**, generate a single-use invitation link that expires after 24 hours for each device. Registered devices can be enabled, disabled, configured for specific event types and sent test notifications without requiring separate administrator accounts.

## License

This project is licensed under the MIT License. See [LICENSE](./LICENSE) for details.
