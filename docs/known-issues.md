# Known Issues and Defined Fix Paths

These issues are understood, not overlooked. Each has a specific, implementable fix path documented here.

---

## 1. Vehicle timezone — production bug

### Problem

Vehicle operating hours are stored as bare `HH:MM` strings with no timezone context. The values are interpreted as UTC, meaning the offset between stored time and local dealer time is baked in at seed time and never updated.

This breaks in two distinct ways:

**Daylight Saving Time transitions.** Any location that observes DST shifts its UTC offset seasonally. For example, Dublin (Ireland) uses UTC+1 in summer and UTC+0 in winter. A value of `"07:00"` stored to represent 08:00 local in summer silently becomes 07:00 local after the October clock change — a one-hour shift with no code change. This affects roughly 6 months of the year for every DST-observing timezone.

**Non-UTC fixed offsets.** A dealer in a UTC+5:30 timezone (e.g. India, no DST) must store `"02:30"` to represent 08:00 local. A dealer in UTC−5 (e.g. US Eastern Standard) must store `"13:00"`. These offsets must be manually calculated at seed time and are invisible to anyone reading the data. If a vehicle is moved to a different location or the seed data is regenerated without recalculating, the hours are wrong with no warning.

```json
"availableFromTime": "07:00"  // opaque — is this UTC? local? which local?
```

### Impact

Incorrect operating hours for any vehicle in a DST-observing timezone during the non-summer half of the year, and for any vehicle whose seed-time UTC offset was calculated incorrectly. Bookings can be made outside actual dealer hours. The UI displays wrong slot times. The bug is silent — no error is raised, hours just shift.

### Defined fix path

**Step 1 — Migration (add timezone column, no default)**

```sql
ALTER TABLE vehicles ADD COLUMN timezone TEXT NOT NULL;
```

No `DEFAULT` — every vehicle must declare timezone explicitly. Missing timezone causes the seed to abort rather than silently apply the wrong zone.

**Step 2 — vehicles.json — revert to actual local times and add timezone**

```json
{
  "availableFromTime": "08:00",
  "availableToTime":   "18:00",
  "timezone": "Europe/Dublin"
}
```

**Step 3 — Install `date-fns-tz`** (companion to the existing `date-fns`)

**Step 4 — `availabilityService.ts` — convert local hours to UTC per date**

```ts
import { fromZonedTime } from 'date-fns-tz';

const openUtc = fromZonedTime(
  `${dateOnly}T${vehicle.availableFromTime}:00`,
  vehicle.timezone
);
// Returns 07:00Z in summer (UTC+1), 08:00Z in winter (UTC+0) — correct
```

**Step 5 — `candidateSelector.ts` — remove SQL `::time` comparison**

The existing SQL `::time` string comparison is wrong for non-UTC timezones. Replace with an application-code filter using `fromZonedTime()` per vehicle after fetching all candidates for the location:

```ts
vehicles.filter(v => {
  const openUtc  = fromZonedTime(`${dateOnly}T${v.availableFromTime}:00`, v.timezone);
  const closeUtc = fromZonedTime(`${dateOnly}T${v.availableToTime}:00`, v.timezone);
  return startTime >= openUtc && endTime <= closeUtc;
});
```

**Step 6 — API response — add timezone field**

```ts
{ date, timezone: "Europe/Dublin", slots }
```

Lets the widget display slot times in vehicle-local time (test drives are physical — location time matters, not the user's browser timezone).

**Step 7 — Widget `SlotGrid` — display in vehicle local time**

Use `formatInTimeZone(slotDate, timezone, 'HH:mm')` from `date-fns-tz` with the `timezone` from the API response.

**Step 8 — `slot_locks`, `reservations`, `slotComputation`** — no changes. These operate on UTC `TIMESTAMPTZ` throughout. The fix is entirely at the edges (slot generation and display).

**Why no DEFAULT timezone**

A `DEFAULT` silently applies the wrong timezone to any future vehicle added without the field. A required column means the system refuses to operate without an explicit declaration — a New York fleet uses `"America/New_York"` with zero code changes.

**Test fixtures** should use `timezone: 'UTC'` so `fromZonedTime()` is the identity function and tests remain date-independent.

**Effort estimate:** ~4 hours. New dependency: `date-fns-tz`.

---

## 2. Slot locks grow forever

### Problem

`slot_locks` has no TTL or cleanup. Historical slot locks accumulate indefinitely. At 100 vehicles × 40 slots/day × 365 days = 1.46M rows/year. Table bloat eventually degrades `INSERT` performance on the booking write path.

### Partial fix applied

Migration `002_idx_slot_locks_slot_start.sql` adds:

```sql
CREATE INDEX IF NOT EXISTS idx_slot_locks_slot_start ON slot_locks (slot_start);
```

This makes the cleanup query fast when run.

### Remaining fix

Add a cleanup script and schedule it daily:

```ts
// nevo-api/scripts/cleanup.ts
await db.deleteFrom('slot_locks')
  .where('slot_start', '<', sql`now() - interval '1 day'`)
  .execute();
```

Add to `package.json`:
```json
"cleanup": "node --loader ts-node/esm scripts/cleanup.ts"
```

Schedule via cron (VM) or Kubernetes CronJob:
```
0 2 * * * cd /app && npm run cleanup
```
Runs at 02:00 daily UTC, removes all past slot locks.

---

## 3. No cancellation flow

### Problem

No way to cancel a reservation. `slot_locks` rows persist forever, freed slots are never reclaimed. The `reservations` table has no `cancelled_at` or `status` column. Customers cancel, dealers reschedule — this is a real-world gap.

### Defined fix path

**Migration:**
```sql
ALTER TABLE reservations ADD COLUMN cancelled_at TIMESTAMPTZ;
```

**New endpoint: `DELETE /api/reservations/:id`**
1. Look up the reservation to get `vehicle_id`, `start_time`, `end_time`.
2. Compute slot keys for the original booking (same formula as `bookSlot`).
3. `DELETE FROM slot_locks WHERE vehicle_id = $1 AND slot_start = ANY($slots)`.
4. `UPDATE reservations SET cancelled_at = now() WHERE id = $1`.

**Repository interface** — add `cancelReservation(id: string): Promise<void>`.

**Widget** — add cancel button on `SUCCESS` state (guarded by time: can only cancel before the slot starts).

---

## 4. ~~No load test evidence~~ — resolved

Tests run and documented in [docs/load-test-results.md](load-test-results.md).

**Key results (2026-06-23):**

| Metric | Single instance | 3-replica cluster |
|---|---|---|
| Read throughput p50 | 7,605 req/s / 2 ms | 6,480 req/s / 4 ms |
| Write throughput p50 | 7,406 req/s / 2 ms | 7,029 req/s / 4 ms |
| Concurrent contention (50–100 parallel, same slot) | 1 booking, 0 double | 1 booking, 0 double |

Design target of 60 write/sec peak is confirmed with substantial headroom. Double-booking prevention holds under distributed load across 3 replicas sharing one PostgreSQL instance.

---

## 5. No booking confirmation email or SMS

### Problem

Customers receive no confirmation after booking. For a test drive service, customers need a receipt and a reminder before the appointment.

### Defined fix path

On successful `INSERT` to `reservations`:

- **Email** via SendGrid / AWS SES / Postmark — include vehicle type, location, start time in local timezone, dealer address.
- **SMS** via Twilio — include time and a cancellation link.

E.164 phone validation (now implemented) is the prerequisite for SMS — unblocked.

Recommended implementation: publish a `reservation.created` event to an internal queue (SQS, BullMQ) and handle notifications asynchronously, keeping the booking write path fast.

---

## 6. `location` is a freeform string

### Problem

`location: "dublin"` is a bare string with no validation, no coordinates, no timezone, and no capacity limit. At real scale, location needs to be a proper entity so nearest-dealer finding, timezone derivation, and per-location capacity rules are possible.

### Defined fix path

```sql
CREATE TABLE locations (
  id       TEXT PRIMARY KEY,   -- "dublin", "cork"
  name     TEXT NOT NULL,
  timezone TEXT NOT NULL,      -- IANA, e.g. "Europe/Dublin"
  lat      DECIMAL,
  lng      DECIMAL
);

ALTER TABLE vehicles
  ADD COLUMN location_id TEXT REFERENCES locations(id);
```

Once `locations.timezone` exists, the vehicle-level `timezone` column (from Issue 1) can be removed — it derives from the vehicle's location.

API: add `GET /api/locations` to let the widget build a dealer picker when the embedding page does not hardcode a location.

---

## 7. Observability — log-based metrics available today

Structured logs are emitted for every meaningful event
with consistent field names. A log aggregator can derive
the following metrics without OpenTelemetry:

  Metric                     Log event field
  ─────────────────────────────────────────────────────
  Booking confirmation rate  event='booking.confirmed'
  Conflict rate              event='slot_lock.conflict'
  No-availability rate       event='booking.no_availability'
  Vehicle not found rate     event='booking.vehicle_not_found'
  Deadlock frequency         event='slot_lock.deadlock_retry'
  Idempotency hit rate       event='slot_lock.idempotent_return'
  Booking duration P95/P99   booking.confirmed → durationMs
  Candidate selection time   candidate.selection → durationMs
  Availability slot fill     availability.check →
                             availableSlots/totalSlots

All events include `location` and `vehicleType` dimensions
for grouping. All events carry `reqId` from Fastify so
a single request can be traced end to end by searching
one `reqId` value.

When OpenTelemetry is added these log events map
directly to span attributes and metric dimensions —
no structural change to the logging calls needed.
