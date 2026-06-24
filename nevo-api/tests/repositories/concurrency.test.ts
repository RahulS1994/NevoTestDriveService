import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestDb, createTestRepo, insertTestVehicle, cleanupVehicle, testDate, TEST_CUSTOMER } from './helpers.js';
import type { Kysely } from 'kysely';
import type { Database } from '../../app/models/index.js';

const VEHICLE_ID = 'test-concurrent-v1';

let db: Kysely<Database>;

beforeAll(async () => {
  db = createTestDb();
  await insertTestVehicle(db, VEHICLE_ID, { minimum_minutes_between_bookings: 15 });
});

afterAll(async () => {
  await cleanupVehicle(db, VEHICLE_ID);
  await db.destroy();
});

describe('concurrent bookings on the same slot', () => {
  it('exactly one booking wins when 10 fire simultaneously', async () => {
    const startTime = testDate(9, 0);
    const endTime = testDate(9, 45);
    const repo = createTestRepo(db);

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        repo.bookSlot({
          vehicleId: VEHICLE_ID,
          startTime,
          endTime,
          ...TEST_CUSTOMER,
          idempotencyKey: `concurrent-same-slot-${i}`,
          minimumMinutesBetweenBookings: 15,
        })
      )
    );

    const confirmed = results.filter((r) => r.status === 'CONFIRMED');
    const conflicted = results.filter((r) => r.status === 'CONFLICT');

    expect(confirmed).toHaveLength(1);
    expect(conflicted).toHaveLength(9);
  });

  it('bookings within the buffer window all conflict', async () => {
    // 09:00-09:45 is already booked by the previous test — 09:30 is inside the buffer zone
    const startTime = testDate(9, 30); // lockStart = 09:15, inside existing booking's range
    const endTime = testDate(10, 15);
    const repo = createTestRepo(db);

    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        repo.bookSlot({
          vehicleId: VEHICLE_ID,
          startTime,
          endTime,
          ...TEST_CUSTOMER,
          idempotencyKey: `concurrent-buffer-${i}`,
          minimumMinutesBetweenBookings: 15,
        })
      )
    );

    expect(results.every((r) => r.status === 'CONFLICT')).toBe(true);
  });
});
