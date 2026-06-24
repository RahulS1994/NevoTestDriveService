# Nevo Test Drive — Engineering Decisions

This document records the non-obvious decisions made during design and build, the alternatives considered, and the reasoning for each choice. The goal is to make the thinking transparent, not to justify every line of code.

---

## Decision 1 — conflict prevention: discretized slot-lock

**Options considered:**

- **Distributed lock (Redis Redlock).** Rejected. Without a fencing token, a process can hold a lock, stall past its TTL, lose the lock, then resume and write — causing a double booking. A correct fix requires the storage layer to validate a fencing token on write, which means you need database-level atomicity regardless. That's two systems in the critical path instead of one, with lower combined availability.

- **Optimistic concurrency (check-then-write with version).** Viable, but moves overlap-detection into application code and requires a retry loop. More moving parts than letting the database reject the conflict outright.

- **PostgreSQL exclusion constraint (`EXCLUDE USING gist`).** Elegant — makes overlapping reservations physically impossible in a single `INSERT`. Rejected as the primary mechanism because it depends on `btree_gist` and PostgreSQL-specific range exclusion. The most safety-critical guarantee in the system should not be tied to one vendor's extension.

- **Discretized slot-lock with standard `UNIQUE` constraint (chosen).** Time is divided into 15-minute slots matching the UI grid. A booking computes the full set of slot keys it occupies — duration plus rounded buffer padding before the start — and inserts them atomically with the reservation row. Any collision rolls back the whole transaction. This relies only on a `UNIQUE` constraint and a transaction — standard SQL, portable to any relational database, achievable in NoSQL via conditional writes.

**Slot range is pre-buffer only:** `[startTime - roundedBuffer, endTime)`. Symmetric buffer (pre + post) causes two consecutive bookings separated by exactly the minimum gap to both claim the boundary slot. Pre-buffer only correctly handles the boundary: a booking at `endTime + buffer` has `lockStart = endTime`, which does not overlap the previous booking's range.

**Ascending insert order** prevents multi-row deadlocks structurally — not just as a recovery mechanism. Proved by `deadlock.test.ts` run 5× consistently.

**Error discrimination:**
```
23505, constraint = reservations_idempotency_key_key → duplicate submission → CONFIRMED
23505, slot_locks PK                                  → slot taken → CONFLICT
40P01                                                 → deadlock → RETRY_SAME
```

The `ReservationRepository` interface is a genuine extension point — adding a new backend (MongoDB bucket pattern, Postgres exclusion constraint) means implementing the interface and adding one case to the factory switch. Nothing above that layer changes. Portability here means different deployments choosing different backends from day one, not migrating one running system.

---

## Decision 2 — even distribution: minutes-based utilisation ranking

**Rejected:** random (doesn't converge to fairness), strict round-robin (fragile to cancellations, breaks when vehicles have different operating hours).

Three iterations reached the final design:

**Iteration 1 — raw booking COUNT (initial)**
Simple and correct for identical vehicles. Problem: unfair when same-type vehicles have different operating windows, available days, or buffer gaps. A vehicle with 2 bookings in a 600-minute window is half as loaded as one with 2 bookings in a 360-minute window; raw count cannot detect this.

**Iteration 2 — same day-of-week COUNT (considered, rejected)**
Filter the JOIN to `EXTRACT(DOW FROM r.start_time) = $dayOfWeek` so Saturday bookings don't penalise a Monday selection. Eliminates DOW contamination but the problem goes deeper: the numerator is now filtered (only same-DOW bookings counted) while the denominator (`effectiveCapacity`) is computed over the full 14-day window. Filtered numerator / unfiltered denominator is an asymmetric comparison — mathematically incorrect regardless of whether the per-day numbers happen to cancel out in the symmetric case.

**Iteration 3 — minutes-based utilisation rate (chosen)**

```
utilisation = totalConsumed / grossAvailableMinutes

totalConsumed        = bookedMinutes + bookingCount × roundedBuffer
grossAvailableMinutes = Σ (operating window minutes) per available day in the 14-day window
roundedBuffer        = ceil(buffer / granularity) × granularity  — same formula as bookSlot
```

`bookedMinutes` is the SQL `SUM` of actual booking durations — no filtering by day-of-week. The denominator already accounts for which days each vehicle operates by enumerating the full window in application code. Buffer overhead is included because each booking consumes its duration plus a gap that cannot be reused; a 30-min buffer vehicle is more loaded than a 15-min buffer vehicle for the same booked minutes.

The SQL JOIN covers the full 14-day window with no DOW filter. Gross available minutes are computed in application code from vehicle metadata already in memory — no extra DB query, no normalisation needed. A 14-day window contains exactly 2 of each day-of-week, perfectly symmetric across all vehicles.

`ScoringFn` is injectable — future parameters (vehicle age, maintenance schedule, customer preference, geographic proximity) can be incorporated by passing a different scoring function without changing the `rankVehicles` interface. Window size is configurable via `RankingContext.windowDays`, currently 14 to match the booking horizon.

Ranking lives in `distributionRanker.ts` (application code, not SQL) for two reasons:
1. Vehicle metadata required for grossAvailableMinutes is already at the application layer.
2. Pure-function unit tests (`distributionRanker.test.ts`) can verify the ranking logic without a database.

This is a fairness heuristic — if the top candidate is taken under contention, the orchestrator tries the next. Fairness is allowed to be occasionally imperfect; safety (no double booking) is the guarantee and is never compromised.

Load data is not precomputed or cached. A denormalised counter can only stay accurate going up — nothing writes to the database when time elapses, so it would drift silently. The indexed join on `(vehicle_id, start_time)` is cheap and always exactly correct.

---

## Decision 3 — PostgreSQL over NoSQL

Two reasons, in order of importance:

1. **Consistency.** Preventing a double booking is a CAP consistency problem. SQL makes strong consistency the default for transactional writes; most NoSQL systems require opting in explicitly.

2. **Aggregation.** "Least-loaded vehicle" is a join + group-by + count — native to SQL, awkward in a document store without maintaining a hand-built counter.

---

## Decision 4 — scale and cost reasoning

Sized against 5,000 locations × 10 vehicles × 10 bookings/day = ~60 write/sec peak. Comfortably inside a single modest PostgreSQL instance because conflict prevention is scoped per vehicle — writes to different vehicles never contend.

The candidate-selection join stays cheap regardless of table history because of a composite index on `(vehicleId, startTime)` — Postgres seeks directly to each candidate's near-term rows. `slot_locks` stays bounded to active future bookings regardless of history: past slots serve no purpose and are pruned on a rolling schedule.

---

## Decision 5 — no real-time availability updates

Considered WebSocket push (slot disappears immediately when another customer books it). Rejected: for a typical vehicle with ~8 bookings in a 10-hour window, the probability of two users targeting the same slot within a 2-minute decision window is roughly 2-3% (Poisson estimate). The rare conflict is handled gracefully by the retry-on-conflict flow at submit time. A persistent connection layer would add permanent operational surface area to solve an edge case that barely occurs. Revisit only if a specific vehicle saw ticket-drop-like demand.

---

## Decision 6 — duration is a business configuration, not a user choice

Customers don't choose test drive length — it's configured per embed the same way `vehicleType` and `location` are. The API validates `durationMins` is a positive multiple of `slotGranularityMinutes` (not a user-visible constraint — the widget only offers valid options) and caps at 120 minutes. Both availability and reservation endpoints enforce this identically so a duration the availability endpoint shows is always bookable.

---

## Decision 7 — exactly two endpoints

Originally considered a separate vehicle-details endpoint and a catalog endpoint. Both removed. Function A returns a full day's slot grid — `{date, slots: [{time, available}]}` — from the same request shape the spec defines. A slot is available if any matching vehicle is free for it; which specific vehicle is assigned stays deferred to Function B. The availability check reads only `reservations`, never `slot_locks` — it is a best-effort display, not a commitment. Function B always re-validates atomically regardless of what was read moments earlier.

No catalog/discovery endpoint. Assumption: the master page knows its own (location, vehicleType) pairs statically, the same way a dealership page knows its own inventory.

---

## Decision 8 — read scaling documented, not built

`checkAvailability` reads only `reservations` with no locking overhead. At ~20-50 reads per completed booking against a ~60 bookings/sec peak: roughly 1,200-3,000 reads/sec — inside what a single indexed Postgres instance handles for this query.

Documented plan for when it's needed:
- First lever: read replicas, routing availability reads there. Safe because this read path was already designed to be non-authoritative.
- Second lever: short-TTL cache keyed on `{vehicleType}:{location}:{date}`, invalidated on write.

Note: caching here does not conflict with rejecting Redis as a lock (Decision 1). A lock must be exactly right always; a cache is explicitly allowed to be stale. These are opposite correctness requirements.

---

## Decision 9 — client-generated idempotency key

The client generates a UUID on "Confirm" click, reused for network retries of the same attempt, new key on any new booking intent. Server enforces uniqueness via `UNIQUE` constraint — a duplicate insert fails atomically, the handler returns the existing reservation.

Content-based deduplication (match on vehicleId + startTime + email) was considered and rejected: it conflates "looks similar" with "same user action." A customer correcting a typo between attempts would be treated as a different request. The client-generated key tracks actual intent. Critically, idempotency failing is not a safety problem — the worst outcome is one extra reservation for one customer, never a double booking. `slot_locks` is completely independent of idempotency keys.

---

## Decision 10 — widget, not just a component

Treated the spec's "simple front-end UI component" as a widget: clean props API, CSS Modules for scoped styles, multiple instances verified to coexist safely (dedicated test, not just claimed). Chose the light end of the widget spectrum — not Shadow DOM, not a standalone script bundle, not an iframe. No non-React host page is anywhere in evidence in the brief. Stated explicitly in the README as an interpretation of an ambiguous requirement.

State machine uses a discriminated union (`SELECTING_DATE | FETCHING_AVAILABILITY | SELECTING_SLOT | ENTERING_DETAILS | CONFIRMING | SUCCESS | SLOT_TAKEN | ERROR`) — no boolean flags, impossible states unrepresentable.

On success: availability is re-fetched from the server rather than updated locally. Computing which slots to disable requires the same buffer/granularity math as the backend — duplicating that in the frontend would put business rules in the wrong layer.

---

## Decision 11 — layered architecture, no DI container

Three layers: `routes/handlers/` (Fastify, HTTP), `services/` (business logic, no Fastify/Kysely imports), `repositories/` (data access, behind interface). No DI container — two endpoints don't justify the ceremony. One hard rule: `services/` never imports framework code. Verified by grep.

Route registration uses `FastifyPluginAsync` per endpoint, aggregated in `routes/index.ts`. Fastify instance named `server` throughout — never `fastify` — to distinguish the application instance from the framework import.

Config uses `node-config` (file-layered loading) with a TypeBox validation wrapper (type safety + schema defaults). Two values lock into `deployment_metadata` on first startup — `repository.implementation` and `slotGranularityMinutes` — because changing either after data exists risks silent correctness corruption. Mismatch on startup fails before the server accepts any request.

---

## Decision 12 — no DTO layer

In Spring, DTOs are the deserialization target. In Node.js + Fastify, JSON parsing is built-in, TypeBox validates the plain object, and the TypeScript type inferred from the schema is the compile-time guarantee. No separate deserialization layer means no DTOs. Input validation schemas live in `routes/` alongside the route that uses them.

One model file per table: `vehicle.table.ts` (snake_case, Kysely's view) + `vehicle.ts` (camelCase, service layer's view). The repository maps between them once. `models/index.ts` assembles Kysely's `Database` type. `slotComputation.ts` lives in `services/` and is imported by `SlotLockRepository` — one canonical implementation, not two.

---

## Decision 13 — UTC in code, not environment config

`TZ=UTC` is deliberately not set anywhere. An environment variable can be missing or wrong; correct code cannot. Enforcement: `TIMESTAMPTZ` on all timestamp columns, `date-fns` UTC functions (`getUTCDay`, `getUTCHours`, `addMinutes`) at every call site, TypeBox pattern validating `Z` or `+00:00` suffix on all API inputs.

Vehicle hours stored as UTC values reflecting Dublin local operating hours (UTC+1 in summer: 08:00 Dublin = 07:00 UTC stored). Day abbreviations normalized to standard (`thu` not `thur`) at seed time. `DAY_KEYS` defined explicitly — not generated by a date library.

---

## Data quality notes

- Day abbreviations in the provided `vehicles.json` used `"thur"`. Normalized to standard `"thu"` at seed time. Standard abbreviations mean future data sources (fleet files, CMS exports) match without special-casing.
- Sample data has one vehicle per (type, location) pair. Even distribution is verified separately in `distribution.test.ts` with a dedicated fixture — the seed data has nothing to distribute across.
- `tesla_modelx` opens at 10:00 UTC (09:00 UTC+1). Demo sequence uses 10:00 start time so both Model 3 and Model X are within operating hours.

**Confirmed demo sequence:**
```
Step 1 → tesla_model3/dublin, 2026-07-08T10:00:00Z, 45min → 201 (tesla_1001)
Step 2 → same slot, new idempotencyKey              → 422 NO_AVAILABILITY
Step 3 → tesla_modelx/dublin, same slot             → 201 (tesla_1002)
Step 4 → tesla_model3/dublin, 2026-07-08T11:00:00Z → 201 (boundary: 10:00+45min+15min=11:00)
```

---

## Trade-offs I'd revisit with more time

- **Vehicle timezone field.** Vehicle hours are stored as UTC offsets of Dublin local time. A `timezone TEXT` column (`"Europe/Dublin"`) would allow correct display for users in other timezones without approximation.
- **Authentication and rate limiting.** Deliberately out of scope — flagged here, not silently omitted.
- **PgBouncer for >5 replicas.** Documented in [HOSTING.md](HOSTING.md). Not built — not needed at current scale.
- **Read replicas for availability queries.** The `ReservationRepository` interface makes this a one-file change inside `SlotLockRepository` — route availability reads to a replica, writes stay on primary.
- **Load counted over 14-day horizon, not same-day.** Simpler to reason about and test. Would revisit against real usage data to see if same-day load is a more useful fairness signal.
