# Nevo Test Drive Service — Technical Design

## 1. Requirements

### Functional
| ID | Requirement |
|---|---|
| FR-1 | Book a test drive for a given vehicle type, location, date/time, and duration |
| FR-2 | No double bookings — concurrent requests for the same slot must be handled safely |
| FR-3 | Configurable minimum gap between bookings per vehicle |
| FR-4 | Even distribution across same-type vehicles at the same location |
| FR-5 | Idempotent booking — duplicate submissions return the same reservation |
| FR-6 | Embeddable booking widget, configurable at embed time |

### Non-functional
| ID | Requirement | Type |
|---|---|---|
| NFR-1 | Correctness — no double bookings under any concurrency | Safety-critical |
| NFR-2 | Exactly two API endpoints (Function A + Function B) | Constraint |
| NFR-3 | `./dev.sh` — one-step setup, no pre-installed assumptions | Binary |
| NFR-4 | Configurable slot granularity (15 min default) | Config |

---

## 2. High-level architecture

```mermaid
flowchart TD
    Browser["Browser"]

    subgraph UI["nevo-ui (nginx)"]
        Widget["TestDriveWidget\nReact · CSS Modules"]
    end

    subgraph API["nevo-api (Fastify · TypeScript)"]
        R1["GET /api/availability"]
        R2["POST /api/reservations"]
        H["handlers/"]
        S["services/\navailabilityService · bookingOrchestrator\ncandidateSelector · slotComputation · days"]
        RI["ReservationRepository\n«interface»"]
        SLR["SlotLockRepository\nKysely · Postgres"]
        PGX["PostgresExclusionRepository\nEXCLUDE USING gist"]:::unbuilt
        MDB["MongoDBRepository\nbucket pattern"]:::unbuilt
    end

    PG[("PostgreSQL\nvehicles · reservations\nslot_locks · deployment_metadata")]

    Browser -->|"static assets"| Widget
    Widget -->|"GET /api/availability"| R1
    Widget -->|"POST /api/reservations"| R2
    R1 --> H --> S --> RI --> SLR --> PG
    R2 --> H
    RI -.->|"not built"| PGX
    RI -.->|"not built"| MDB

    classDef unbuilt fill:#f5f5f5,stroke:#aaa,stroke-dasharray:4 4,color:#888
```

---

## 3. Project structure

```
nevo-test-drive/
├── docs/                          ← TDD, architecture journal
├── nevo-api/
│   ├── config/                    ← node-config layered JSON + env var mappings
│   ├── app/
│   │   ├── index.ts               ← server startup + plugin registration
│   │   ├── utils/                 ← db, logger, config schema, deployment guard
│   │   ├── routes/                ← FastifyPluginAsync per endpoint + TypeBox schemas
│   │   ├── handlers/              ← request parsing, delegates to services
│   │   ├── services/              ← business logic (no Fastify/Kysely imports)
│   │   ├── repositories/          ← ReservationRepository interface + SlotLockRepository
│   │   ├── models/                ← Kysely table types + domain types
│   │   └── exceptions/            ← error classes + Fastify error handler
│   ├── migrations/                ← SQL DDL
│   ├── scripts/                   ← migrate + seed runners
│   └── tests/
│       ├── unit/                  ← pure function tests (days, slotComputation)
│       ├── repositories/          ← concurrency, deadlock, idempotency, distribution
│       └── api/                   ← end-to-end HTTP tests
├── nevo-ui/
│   ├── src/
│   │   ├── TestDriveWidget/       ← embeddable widget (components, hooks, api client, types)
│   │   └── demo/                  ← 3-widget demo page
│   └── tests/                     ← widget integration tests
├── docker-compose.yml             ← 5 services: postgres, migrate, seed, api, ui
├── docker-compose.scaled.yml      ← 3 API replicas behind Traefik
├── dev.sh                         ← one-step local setup
└── README.md
```

**Tech stack:**

| Layer | Choice |
|---|---|
| API framework | Fastify + TypeBox |
| Query builder | Kysely |
| Config | node-config + TypeBox validation wrapper |
| Date handling | date-fns UTC functions |
| Test runner | Vitest |
| UI | React + CSS Modules + Vite |

---

## 4. Database schema

```mermaid
erDiagram
    vehicles {
        TEXT id PK
        TEXT type
        TEXT location
        TIME available_from_time
        TIME available_to_time
        TEXT[] available_days
        INT minimum_minutes_between_bookings
    }

    reservations {
        UUID id PK
        TEXT vehicle_id FK
        TIMESTAMPTZ start_time
        TIMESTAMPTZ end_time
        TEXT customer_name
        TEXT customer_email
        TEXT customer_phone
        TEXT idempotency_key "UNIQUE"
        TIMESTAMPTZ created_at
    }

    slot_locks {
        TEXT vehicle_id FK
        TIMESTAMPTZ slot_start
    }

    deployment_metadata {
        TEXT key PK
        TEXT value
        TIMESTAMPTZ set_at
    }

    vehicles ||--o{ reservations : "vehicle_id"
    vehicles ||--o{ slot_locks : "vehicle_id"
```

> `TIME` columns interpreted as UTC. `slot_locks` has no reservation FK — decouples insert order within the booking transaction.

---

## 5. Core algorithms

### 5.1 Booking orchestrator

```mermaid
flowchart TD
    REQ(["POST /api/reservations"]) --> VAL{"durationMins\n% granularity = 0?"}
    VAL -- no --> E400["400 VALIDATION_ERROR"]
    VAL -- yes --> SEL["selectCandidates\nrankVehicles: totalConsumed / grossAvailableMinutes\n(full 14-day window, no DOW filter)"]
    SEL --> EMPTY{"candidates\nempty?"}
    EMPTY -- yes --> E422["422 NO_AVAILABILITY"]
    EMPTY -- no --> PICK["candidate = candidates[i]"]

    PICK --> TXN["BEGIN TRANSACTION\n─────────────────────────\ncompute slot keys\n  lockStart = startTime − roundedBuffer\n  lockEnd   = endTime  (exclusive)\nINSERT slot_locks  (slots sorted ASC)\nINSERT reservation"]

    TXN --> ERR{"Postgres\nresult"}

    ERR -- COMMIT --> R201["201 CONFIRMED"]
    ERR -- "23505\nidempotency_key_key" --> R200["200 CONFIRMED\n(return existing reservation)"]
    ERR -- "23505\nslot_locks PK" --> NEXT{"next candidate\nexists?"}
    ERR -- "40P01\ndeadlock_detected" --> BACK["wait + retry\n(same candidate)"]

    BACK --> TXN
    NEXT -- yes --> PICK
    NEXT -- no --> E409["409 CONFLICT"]
```

### 5.2 Slot range — pre-buffer only

`lockStart = startTime − ⌈buffer / granularity⌉ × granularity`  
`slots = [lockStart, lockStart+gran, … , endTime − gran]`  ← half-open, no post-buffer

```
Booking 1:  09:00–09:45, buffer=15m → slots: 08:45 09:00 09:15 09:30
Booking 2 at 10:00 (gap=15m)        → lockStart=09:45 → no overlap → CONFIRMED ✓
Booking 2 at 09:45 (gap=0m)         → lockStart=09:30 → 09:30 in use → CONFLICT ✓
```

Ascending insert order makes deadlock structurally impossible — two transactions locking the same slots in the same order cannot form a circular wait.

### 5.3 Candidate selection — minutes-based utilisation ranking

Vehicles are ranked by **minutes-based utilisation rate** rather than raw booking count. A vehicle with 90 booked minutes in a 6000-minute gross window (1.5%) is correctly ranked ahead of one with 90 booked minutes in a 3600-minute window (2.5%).

**SQL** fetches eligible vehicles with their aggregate load over the configurable window (`windowDays` days, default 14):

```sql
SELECT v.*,
       COALESCE(SUM(EXTRACT(EPOCH FROM (r.end_time - r.start_time)) / 60), 0) AS booked_minutes,
       COUNT(r.id) AS booking_count
FROM vehicles v
LEFT JOIN reservations r ON r.vehicle_id = v.id
  AND r.start_time >= now()
  AND r.start_time <  now() + interval '1 day' * $windowDays
WHERE v.type     = $1 AND v.location = $2
  AND $dayKey           = ANY(v.available_days)
  AND $startTimeStr::time >= v.available_from_time
  AND $endTimeStr::time   <= v.available_to_time
GROUP BY v.id
-- No ORDER BY — ranking is done in application code
```

No day-of-week filter on the JOIN. Filtering the numerator by DOW while leaving the denominator unfiltered would be an asymmetric comparison; the denominator (grossAvailableMinutes) already accounts for which days each vehicle operates.

**Application-code ranking** (`distributionRanker.ts`):

```
utilisation = totalConsumed / grossAvailableMinutes

totalConsumed         = bookedMinutes + bookingCount × roundedBuffer
grossAvailableMinutes = Σ (availableToTime − availableFromTime) for each day in the
                        windowDays-day window where the vehicle is available
roundedBuffer         = ceil(buffer / granularity) × granularity  — same formula as bookSlot
```

Buffer overhead is included because each booking consumes its duration plus a gap that cannot be reused. `grossAvailableMinutes` is computed by enumerating each day in the window from vehicle metadata already in memory — no extra DB query. A 14-day window (the default) contains exactly 2 of each day-of-week, perfectly symmetric across all vehicles. Non-multiples of 7 break this symmetry — day-of-week counts vary by 1, which is intentional and tested.

`ScoringFn` is injectable — future parameters can be incorporated by passing a different function to `rankVehicles` without changing the interface. Window size is configurable via `RankingContext.windowDays` (default 14, matches booking horizon). Deterministic tiebreak: `vehicle.id` ascending (locale compare).

### 5.4 Availability read path

Reads only `reservations` (never `slot_locks`). Expands each existing reservation symmetrically by buffer: `[existingStart − buffer, existingEnd + buffer)`, then checks overlap with the requested slot.

---

## 6. API design

### GET /api/availability

```ts
// Query parameters (Fastify AJV coerces strings to correct types)
location: string       // e.g. "dublin"
vehicleType: string    // e.g. "tesla_model3"
startDateTime: string  // UTC — /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|\+00:00)$/
durationMins: number   // must be multiple of slotGranularityMinutes

// Response 200
{ date: string;           // "YYYY-MM-DD"
  slots: { time: string; available: boolean }[];  // "HH:MM", slots past availableToTime excluded
}
```

> Response is safe to cache at CDN/proxy level (30–60s TTL). No side effects.

### POST /api/reservations

```ts
// Request
{ vehicleType: string; location: string;
  startDateTime: string;  // UTC (same pattern)
  durationMins: number;   // multiple of slotGranularityMinutes
  customerName: string; customerEmail: string; customerPhone: string;
  idempotencyKey: string; // UUID, client-generated on Confirm click
}

// Response
201  { reservation }
409  { error: { code: "CONFLICT",         message, requestId } }
422  { error: { code: "NO_AVAILABILITY",  message, requestId } }
400  { error: { code: "VALIDATION_ERROR", message, requestId } }
```

> Server selects vehicle — client sends type + location, not vehicleId.  
> `requestId` is Fastify's per-request ID, present on every error response.

### Error codes

| HTTP | code | trigger |
|---|---|---|
| 400 | VALIDATION_ERROR | schema / durationMins not a multiple of granularity |
| 409 | CONFLICT | all candidates slot-locked |
| 422 | NO_AVAILABILITY | no matching vehicle for slot |
| 500 | INTERNAL_ERROR | unhandled |

### Health

```
GET /healthz → 200 { status: "ok", uptime }           liveness — no DB check
GET /readyz  → 200 { status: "ok", db: "connected" }
             | 503 { status: "degraded", db: "unreachable" }
```

---

## 7. Date and timezone handling

All times are UTC throughout. Enforcement is in code, not environment config (`TZ=UTC` is deliberately not set anywhere — an env var can be missing or wrong; correct code cannot).

- All timestamp columns: `TIMESTAMPTZ` (never bare `TIMESTAMP`)
- Vehicle hours stored as UTC values reflecting local operating hours
  (Dublin UTC+1 in summer: 08:00 local = 07:00 UTC stored)
- `date-fns` UTC functions (`getUTCDay`, `addMinutes`) at every call site
- API validates UTC format at schema level — rejects bare local strings
- Widget displays times as UTC with "All times shown in UTC" label

`DAY_KEYS = ['sun','mon','tue','wed','thu','fri','sat']` — defined explicitly, not generated by a date library. `getDayKey()` uses `getUTCDay()` — machine timezone irrelevant.

---

## 8. Frontend — TestDriveWidget

**Embeddable widget** with CSS Modules isolation. Each mounted instance is fully independent — no shared state, no module-level singletons.

**Props contract:**
```ts
interface TestDriveWidgetProps {
  vehicleType: string;
  location: string;
  durationMins?: number;        // default 45 — business config, not user choice
  apiBaseUrl?: string;
  theme?: { accentColor?: string; fontFamily?: string };
  onBookingComplete?: (reservation: Reservation) => void;
}
```

**State machine** (discriminated union, no boolean flags):

```mermaid
stateDiagram-v2
    [*] --> SELECTING_DATE

    SELECTING_DATE --> FETCHING_AVAILABILITY : date clicked
    FETCHING_AVAILABILITY --> SELECTING_SLOT : grid loaded (300ms min)
    SELECTING_SLOT --> ENTERING_DETAILS : slot clicked
    ENTERING_DETAILS --> CONFIRMING : form submitted\n(idempotencyKey generated)

    CONFIRMING --> SUCCESS : 201
    CONFIRMING --> SLOT_TAKEN : 409 / 422
    CONFIRMING --> ERROR : 400 / 500 / network

    SLOT_TAKEN --> FETCHING_AVAILABILITY : re-fetch slots
    ERROR --> FETCHING_AVAILABILITY : re-fetch slots (409/422/network only)

    SUCCESS --> [*]
```

**Key behaviors:**
- Loading: skeleton pulse on SlotGrid only during FETCHING_AVAILABILITY; submit button disabled + spinner during CONFIRMING
- On SUCCESS: re-fetch availability from server (never update slots locally — buffer math belongs in the backend)
- On 409/422/network error: re-fetch availability then dispatch with fresh slots
- On 400/500: no re-fetch — availability unchanged
- Idempotency key: generated on CONFIRMING entry, reused on network retry, new key on new attempt
- Duration: read-only display from props — not a user choice

**Demo page** renders 3 widgets (Model 3/dublin, Model X/dublin, Model Y/dublin) side by side with flex-wrap for responsiveness.

---

## 9. Major alternatives considered and rejected

| Decision | Chosen | Rejected | Reason |
|---|---|---|---|
| Conflict prevention | Slot-lock, UNIQUE constraint | Postgres EXCLUDE USING gist | Vendor-specific; portability across relational DBs |
| Distributed lock | Rejected entirely | Redis Redlock | Fencing token problem — requires DB conditional writes anyway |
| Datastore | PostgreSQL | NoSQL | Consistency problem; aggregation for fairness query |
| Distribution | Least-loaded + retry | Random; strict round-robin | Convergent fairness; no migration on vehicle fleet change |
| Real-time updates | None | WebSocket push | Contention density too low (~2-3% Poisson); cost not justified |
| Widget scope | Light (CSS Modules) | Shadow DOM, iframe | No non-React host page in evidence; "simple" per spec |
| React Query | Rejected | — | 2 API calls in an explicit state machine; splitting state into cache + reducer adds complexity |
| DTO layer | Rejected | — | No Jackson equivalent in Node.js; TypeBox schema IS the type |

---

## 10. Data quality notes

- Vehicle hours stored as UTC — Dublin is UTC+1 in summer, so `available_from_time = 07:00` represents 08:00 Dublin local time
- Day abbreviations normalized to standard (`thu` not `thur`) at seed time
- No reservations seeded — historical 2023 data has no demo value
- Even distribution verified separately in `distribution.test.ts` with its own fixture (only one vehicle per type in seed data)

---

## 11. What I'd revisit with more time

- Vehicle timezone field — currently vehicle hours are stored as UTC values; a `timezone TEXT` column (e.g. `"Europe/Dublin"`) would allow correct display in vehicle's local time for users in other timezones
- Authentication and rate limiting — deliberately out of scope, flagged not omitted
- PgBouncer for >5 replicas — documented in [HOSTING.md](HOSTING.md), not built
- Read replicas for availability queries — the repository interface makes this a one-file change inside `SlotLockRepository`
- Additional repository implementations (Postgres exclusion constraint, MongoDB bucket pattern) — interface and factory extension point designed to accept them; journal.md Decision 1 documents the designs
