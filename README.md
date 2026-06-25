# Nevo Test Drive Service

Vehicle test-drive booking API with a React widget. Books the least-loaded matching vehicle atomically, prevents double-bookings across concurrent requests, and handles idempotent retries. Designed for a single-command local setup and horizontal-scale deployment.

## Quick start

```bash
cp nevo-api/.env.example nevo-api/.env
cp nevo-ui/.env.example nevo-ui/.env
./dev.sh
```

- Widget: http://localhost:5173
- API:    http://localhost:3000
- Docs:   http://localhost:3000/docs

Requires Docker Desktop (`./dev.sh` installs it on macOS/Linux if absent) and Node.js ≥ 20 for running npm scripts directly.

## Developer guide

### Local dev scripts

| Script | What it does |
|--------|-------------|
| `./dev.sh` | Single API instance — standard local dev |
| `./dev-scaled.sh` | 3 API replicas behind Traefik — demonstrates horizontal scalability |

`./dev-scaled.sh` spins up three API processes sharing one database to prove the slot-lock guarantee holds under concurrent load across multiple instances. Once running, `npm run test:integration` is the right harness to exercise it.

### Database

```bash
cd nevo-api
npm run migrate   # creates/updates schema — idempotent, safe to re-run
npm run seed      # inserts 6 vehicles (3 Dublin, 3 Cork) — idempotent
```

Times are stored in UTC (vehicles operate on Irish time, UTC+1 in summer). See [docs/technical-design-document.md](docs/technical-design-document.md) §4 for the full schema.

Run `npm install` in `nevo-api/` and `nevo-ui/` before using the scripts below directly (the Docker setup does this automatically).

### API scripts (`cd nevo-api`)

| Script | Runs |
|--------|------|
| `npm run migrate` | DB schema migrations |
| `npm run seed` | Seed vehicles |
| `npm test` | Unit tests — no DB needed |
| `npm run test:integration` | Concurrency / slot-lock tests — needs DB |
| `npm run test:api` | End-to-end HTTP tests |
| `npm run test:all` | All suites |
| `npm run build` | TypeScript compile |

### Widget scripts (`cd nevo-ui`)

| Script | Runs |
|--------|------|
| `npm run dev` | Vite dev server |
| `npm run build` | TypeScript + bundle |
| `npm test` | Widget tests |

### Environment variables

| Variable | Default | Notes |
|---|---|---|
| `DATABASE_URL` | `postgres://postgres:postgres@postgres:5432/nevo` | Change `@postgres` → `@localhost` when running the API outside Docker |
| `PORT` | `3000` | API listen port |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `SLOT_GRANULARITY_MINUTES` | `15` | Slot grid resolution in minutes — must divide 60 evenly |
| `REPOSITORY_IMPLEMENTATION` | `postgres-slot-lock` | Backend to use (only option today) |
| `CORS_ORIGINS` | *(empty = allow all)* | Comma-separated origins; set in production |

See `nevo-api/.env.example` and `nevo-ui/.env.example` for copy-paste defaults.

## System overview

Two endpoints. `GET /api/availability` returns the full day's slot grid (cacheable). `POST /api/reservations` selects the least-utilised matching vehicle and books atomically.

```mermaid
flowchart LR
    Widget["React Widget\n(nevo-ui)"]
    API["Fastify API\n(nevo-api)"]
    SVC["Services layer\n(framework-free)"]
    DB[(PostgreSQL)]

    Widget -->|"GET /api/availability\nPOST /api/reservations"| API
    API --> SVC
    SVC -->|"Kysely · SlotLockRepository"| DB
```

The services layer has no framework or DB imports — business logic is testable in isolation. The slot-lock approach (one row per 15-minute slot under a `UNIQUE(vehicle_id, slot_start)` constraint) is why concurrent bookings fail fast without distributed locks or vendor-specific Postgres features.

- Full design: [docs/technical-design-document.md](docs/technical-design-document.md)
- Decision log (why each non-obvious call was made): [docs/journal.md](docs/journal.md)
- Deployment options: [docs/HOSTING.md](docs/HOSTING.md)

## Running tests

```bash
cd nevo-api
npm test                  # unit — no DB needed
npm run test:integration  # concurrency safety — needs Docker DB
npm run test:api          # full HTTP round-trips
npm run test:all          # everything

cd ../nevo-ui && npm test # widget tests
```

`test:integration` and `test:api` are the ones worth reading: `tests/repositories/concurrency.test.ts` proves the slot-lock uniqueness guarantee under concurrent load; `tests/api/reservation.test.ts` covers the full booking flow including conflict detection and idempotency.

## Demo

Clear test data first:

```sql
psql $DATABASE_URL -c "DELETE FROM slot_locks; DELETE FROM reservations;"
```

| Step | Request | Expected | Proves |
|------|---------|----------|--------|
| 1 | `POST /api/reservations` model3/dublin 10:00Z 45min | 201 tesla_1001 | booking works |
| 2 | Same body, new `idempotencyKey` | 422 | conflict detection |
| 3 | Same slot, modelx/dublin | 201 tesla_1002 | type isolation |
| 4 | model3/dublin 11:00Z 45min | 201 | buffer boundary |

## Limitations

- Times in UTC — vehicle hours are Dublin/Cork local time stored as UTC offsets (UTC+1 in summer)
- No auth, no rate limiting — out of scope per spec
- No real-time updates — slot grid refreshes on date select and after booking (see [docs/journal.md](docs/journal.md) Decision 5 for why WebSocket overhead wasn't justified)

## Deployment

Three options (Kubernetes, managed containers, VM + Docker Compose): [docs/HOSTING.md](docs/HOSTING.md).
