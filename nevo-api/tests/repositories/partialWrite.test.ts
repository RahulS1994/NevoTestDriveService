import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestDb, createTestRepo, insertTestVehicle, cleanupVehicle, testDate, TEST_CUSTOMER } from './helpers.js';
import type { Kysely } from 'kysely';
import type { Database } from '../../app/models/index.js';

// Verifies transaction atomicity: when slot_locks INSERT fails (unique violation),
// the reservations INSERT is also rolled back — no orphan reservation row.

const VEHICLE_ID = 'test-partial-v1';
const START_TIME = testDate(9, 0);
const END_TIME = testDate(9, 45);

let db: Kysely<Database>;

beforeAll(async () => {
  db = createTestDb();
  await insertTestVehicle(db, VEHICLE_ID, { minimum_minutes_between_bookings: 15 });
});

afterAll(async () => {
  await cleanupVehicle(db, VEHICLE_ID);
  await db.destroy();
});

describe('partial write atomicity', () => {
  it('rolls back the reservation row when a slot_lock insert fails', async () => {
    // Pre-occupy the slot at 08:45 (the first pre-buffer slot for a 09:00 booking with 15-min buffer).
    // This causes the slot_locks batch insert to fail on that row.
    await db
      .insertInto('slot_locks')
      .values({ vehicle_id: VEHICLE_ID, slot_start: testDate(8, 45) })
      .execute();

    const repo = createTestRepo(db);
    const result = await repo.bookSlot({
      vehicleId: VEHICLE_ID,
      startTime: START_TIME,
      endTime: END_TIME,
      ...TEST_CUSTOMER,
      idempotencyKey: 'partial-write-test-key',
      minimumMinutesBetweenBookings: 15,
    });

    expect(result.status).toBe('CONFLICT');

    // The reservation row must not exist — the transaction was fully rolled back.
    const reservationCount = await db
      .selectFrom('reservations')
      .select(db.fn.count('id').as('count'))
      .where('vehicle_id', '=', VEHICLE_ID)
      .where('start_time', '=', START_TIME)
      .executeTakeFirstOrThrow();

    expect(Number(reservationCount.count)).toBe(0);
  });
});
