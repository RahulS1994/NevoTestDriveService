CREATE TABLE IF NOT EXISTS vehicles (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  location TEXT NOT NULL,
  available_from_time TIME NOT NULL,
  available_to_time TIME NOT NULL,
  available_days TEXT[] NOT NULL,
  minimum_minutes_between_bookings INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id),
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reservations_vehicle_time
  ON reservations (vehicle_id, start_time);

-- slot_locks has no reservationId FK — its only job is to hold space atomically.
-- Which reservation holds a slot is answered by joining reservations by time overlap,
-- an occasional operational query, not a schema constraint.
CREATE TABLE IF NOT EXISTS slot_locks (
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id),
  slot_start TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (vehicle_id, slot_start)
);

CREATE TABLE IF NOT EXISTS deployment_metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  set_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
