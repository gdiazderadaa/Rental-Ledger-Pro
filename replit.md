# Workspace

## Overview

pnpm workspace monorepo using TypeScript. Each package manages its own dependencies.
Tourist rental apartment management app (Gestión Alquiler Turístico).

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **API framework**: Express 5
- **Database**: PostgreSQL + Drizzle ORM
- **Validation**: Zod, `drizzle-zod`
- **API codegen**: Orval (from OpenAPI spec)
- **Build**: esbuild (CJS bundle)
- **Frontend**: React + Vite, TanStack Query, Tailwind CSS, shadcn/ui

## Structure

```text
artifacts-monorepo/
├── artifacts/              # Deployable applications
│   ├── api-server/         # Express API server
│   └── alquiler/           # React+Vite frontend (Tourist Rental Management)
├── lib/                    # Shared libraries
│   ├── api-spec/           # OpenAPI spec + Orval codegen config
│   ├── api-client-react/   # Generated React Query hooks
│   ├── api-zod/            # Generated Zod schemas from OpenAPI
│   └── db/                 # Drizzle ORM schema + DB connection
├── scripts/                # Utility scripts
├── pnpm-workspace.yaml     # pnpm workspace
├── tsconfig.base.json      # Shared TS options
├── tsconfig.json           # Root TS project references
└── package.json            # Root package with hoisted devDeps
```

## App Features

The `alquiler` artifact is a tourist rental apartment management app with:

1. **Reservas** - Manage reservations from Booking.com, Airbnb, and private bookings
   - Track gross amount, platform fees, net amount, cleaning cost
   - Filter by year, view monthly/yearly summaries

2. **Limpiezas** - Track cleaning costs separately
   - Mark individual cleanings as paid/withdrawn
   - Shows total pending amount clearly

3. **Previsión Saldo** - Balance forecast calculator
   - Input current bank balance manually
   - Calculates projected end-of-month balance considering pending cleanings

4. **Resumen Anual** - Annual financial summary with charts by platform and month

## Database Schema

- `reservations` table: platform, guest_name, check_in, check_out, nights, gross_amount, platform_fee, net_amount, cleaning_cost, notes, year, month
- `cleanings` table: date, cost, cleaner_name, reservation_id, paid, paid_at, notes, year, month

## API Routes

- `GET/POST /api/reservations` - List/create reservations
- `GET/PUT/DELETE /api/reservations/:id` - Get/update/delete reservation
- `GET/POST /api/cleanings` - List/create cleanings
- `PUT/DELETE /api/cleanings/:id` - Update/delete cleaning
- `POST /api/cleanings/:id/pay` - Mark cleaning as paid
- `GET /api/summary/:year` - Annual financial summary
- `POST /api/balance-forecast` - Calculate balance forecast

## TypeScript & Composite Projects

Every package extends `tsconfig.base.json` which sets `composite: true`. The root `tsconfig.json` lists all packages as project references.

- **Always typecheck from the root** — run `pnpm run typecheck`
- **`emitDeclarationOnly`** — we only emit `.d.ts` files during typecheck

## Notes

- Do NOT use `zod/v4` in files bundled by esbuild (api-server, db schema). Use `zod` directly.
- Run codegen with: `pnpm --filter @workspace/api-spec run codegen`
- Push DB schema with: `pnpm --filter @workspace/db run push`
