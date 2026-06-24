import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { createTestDb, createTestRepo, insertTestVehicle, cleanupVehicle, testDate, TEST_CUSTOMER } from './helpers.js';
import type { Kysely } from 'kysely';
import type { Database } from '../../app/models/index.js';

// Booking A: 09:00–09:30, buffer 15 → lockRange [08:45, 09:30) → slots {08:45, 09:00, 09:15}
// Booking B: 09:15–09:45, buffer 15 → lockRange [09:00, 09:45) → slots {09:00, 09:15, 09:30}
// Overlap at 09:00 and 09:15 — exactly one must CONFIRM, the other must CONFLICT.
// Ascending insert order prevents circular waits; this verifies the graceful outcome.

const VEHICLE_ID = 'test-deadlock-v1';

let db: Kysely<Database>;

beforeAll(async () => {
  db = createTestDb();
  await insertTestVehicle(db, VEHICLE_ID, { minimum_minutes_between_bookings: 15 });
});

afterEach(async () => {
  // Clear bookings between runs so the test can be repeated.
  await db.deleteFrom('slot_locks').where('vehicle_id', '=', VEHICLE_ID).execute();
  await db.deleteFrom('reservations').where('vehicle_id', '=', VEHICLE_ID).execute();
});

afterAll(async () => {
  await cleanupVehicle(db, VEHICLE_ID);
  await db.destroy();
});

describe('overlapping-but-not-identical concurrent bookings', () => {
  // Run 5 times to catch any ordering-dependent flakiness.
  for (let run = 1; run <= 5; run++) {
    it(`resolves without panic — run ${run}`, async () => {
      const repo = createTestRepo(db);

      const [resultA, resultB] = await Promise.all([
        repo.bookSlot({
          vehicleId: VEHICLE_ID,
          startTime: testDate(9, 0),
          endTime: testDate(9, 30),
          ...TEST_CUSTOMER,
          idempotencyKey: `deadlock-a-run-${run}`,
          minimumMinutesBetweenBookings: 15,
        }),
        repo.bookSlot({
          vehicleId: VEHICLE_ID,
          startTime: testDate(9, 15),
          endTime: testDate(9, 45),
          ...TEST_CUSTOMER,
          idempotencyKey: `deadlock-b-run-${run}`,
          minimumMinutesBetweenBookings: 15,
        }),
      ]);

      // Neither call should throw — all error codes must produce a typed result.
      const statuses = [resultA.status, resultB.status];
      const confirmed = statuses.filter((s) => s === 'CONFIRMED');
      const conflicted = statuses.filter((s) => s === 'CONFLICT');

      // The two slot ranges genuinely overlap, so exactly one wins.
      expect(confirmed).toHaveLength(1);
      expect(conflicted).toHaveLength(1);
    });
  }
});
