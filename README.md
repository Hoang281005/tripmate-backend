# TripMate Backend

Backend REST API for **TripMate** — Collaborative Travel Planning and Management Platform, built as a **Modular Monolith** with NestJS, Prisma ORM, and PostgreSQL 16.

## Tech Stack

- **Framework:** NestJS 12 (TypeScript, ESM)
- **Database:** PostgreSQL 16 (via Docker Compose) + Prisma ORM 6
- **Auth & Security:** Passport/JWT (short-lived Bearer access token + `httpOnly` cookie refresh token), RBAC 2 levels (`SystemRole` & `TripRole`)
- **Validation & Docs:** `class-validator`, `class-transformer`, Swagger UI (`/api/docs`)
- **Testing:** Vitest 5 + Supertest

## Project Structure

```text
src/
├── main.ts                 # Bootstrap, /api/v1 prefix, CORS, cookie-parser, ValidationPipe, Swagger
├── app.module.ts
├── config/                 # env.validation.ts (fails fast on missing required env vars)
├── database/               # Global DatabaseModule & PrismaService
├── common/                 # decorators, filters, guards (RBAC 2-level), interceptors
└── modules/                # Phase 1 MVP modules
    ├── health/             # GET /api/v1/health
    ├── auth/
    ├── users/
    ├── trips/
    ├── members/            # /api/v1/trips/:tripId/members
    ├── itinerary/          # /api/v1/trips/:tripId/itinerary
    ├── places/             # /api/v1/trips/:tripId/places
    └── expenses/           # /api/v1/trips/:tripId/expenses
prisma/
├── schema.prisma           # Phase 1 MVP schema (UUID PKs, Decimal(14,2) money)
├── migrations/             # Prisma SQL migrations
└── seed.ts                 # Minimal dev seed (optional)
```

## Prerequisites

- **Node.js** 20+ (tested on Node 24)
- **Docker Desktop** (for PostgreSQL 16)

## Getting Started

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Configure environment variables**
   ```powershell
   Copy-Item .env.example .env
   ```
   Required variables:
   - `DATABASE_URL` (default points to Docker Postgres on port **`5433`** to avoid conflicting with a local Windows PostgreSQL on `5432`)
   - `JWT_ACCESS_SECRET`
   - `JWT_REFRESH_SECRET`

   Optional during Phase 1 scaffold: `CLOUDINARY_*`, `RESEND_*`.

3. **Start PostgreSQL with Docker Compose**
   ```bash
   docker compose up -d
   ```

4. **Apply Prisma migrations & generate client**
   ```bash
   npx prisma migrate dev
   npx prisma generate
   ```

5. **Run the server**
   ```bash
   # Development (watch mode)
   npm run start:dev

   # Production build & run
   npm run build
   npm run start:prod
   ```

## Useful URLs

- **Health Check:** http://localhost:4000/api/v1/health
- **Swagger API Docs:** http://localhost:4000/api/docs

## Response & Error Envelopes

- **Success:** `{ "data": ..., "meta": ... }`
- **Error:** `{ "statusCode": 400, "message": ..., "error": ..., "timestamp": ..., "path": ... }`

## Scripts

```bash
npm run build      # Compile TypeScript via nest build
npm run lint       # Run oxlint (type-aware)
npm test           # Run unit tests (Vitest)
npm run test:e2e   # Run e2e tests (Vitest + Supertest)
```

## Notes

- All trip-scoped routes are nested under `/api/v1/trips/:tripId/...` so `TripRolesGuard` enforces membership consistently.
- `SystemRole.ADMIN` does **not** bypass `TripRolesGuard` for private trip data.
- `docker-compose.yml` maps host port **`5433` → container `5432`**. Change it if you want a different host port, and update `DATABASE_URL` in `.env` accordingly.
