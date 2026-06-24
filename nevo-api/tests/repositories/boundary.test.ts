import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestDb, createTestRepo, insertTestVehicle, cleanupVehicle, testDate, TEST_CUSTOMER } from './helpers.js';
import type { Kysely } from 'kysely';
import type { Database } from '../../app/models/index.js';

// Pre-buffer only model: booking A at 09:00–09:45 locks [08:45, 09:45) = {08:45, 09:00, 09:15, 09:30}
// B at 10:00: lockStart = 09:45, not in A's range → CONFIRMED
// B at 09:45: lockStart = 09:30, inside A's range → CONFLICT

const VEHICLE_15 = 'test-boundary-v15';
const VEHICLE_10 = 'test-boundary-v10';

let db: Kysely<Database>;

beforeAll(async () => {
  db = createTestDb();
  await insertTestVehicle(db, VEHICLE_15, { minimum_minutes_between_bookings: 15 });
  await insertTestVehicle(db, VEHICLE_10, { minimum_minutes_between_bookings: 10 });
});

afterAll(async () => {
  await cleanupVehicle(db, VEHICLE_15);
  await cleanupVehicle(db, VEHICLE_10);
  await db.destroy();
});

describe('booking at exactly (endTime + buffer) is CONFIRMED', () => {
  it('confirms the boundary booking and conflicts the within-buffer booking', async () => {
    const repo = createTestRepo(db);

    // Book A: 09:00–09:45. Locks slots {08:45, 09:00, 09:15, 09:30}.
    const bookingA = await repo.bookSlot({
      vehicleId: VEHICLE_15,
      startTime: testDate(9, 0),
      endTime: testDate(9, 45),
      ...TEST_CUSTOMER,
      idempotencyKey: 'boundary-booking-a',
      minimumMinutesBetweenBookings: 15,
    });
    expect(bookingA.status).toBe('CONFIRMED');

    // Fire both boundary candidates concurrently.
    const [atBoundary, withinBuffer] = await Promise.all([
      // B at 10:00: lockStart = 09:45, no overlap → CONFIRMED
      repo.bookSlot({
        vehicleId: VEHICLE_15,
        startTime: testDate(10, 0),
        endTime: testDate(10, 45),
        ...TEST_CUSTOMER,
        idempotencyKey: 'boundary-at-10-00',
        minimumMinutesBetweenBookings: 15,
      }),
      // B at 09:45: lockStart = 09:30, 09:30 is in A's slots → CONFLICT
      repo.bookSlot({
        vehicleId: VEHICLE_15,
        startTime: testDate(9, 45),
        endTime: testDate(10, 30),
        ...TEST_CUSTOMER,
        idempotencyKey: 'boundary-at-09-45',
        minimumMinutesBetweenBookings: 15,
      }),
    ]);

    expect(atBoundary.status).toBe('CONFIRMED');
    expect(withinBuffer.status).toBe('CONFLICT');
  });
});

describe('sub-granularity buffer rounds up to next grid slot', () => {
  it('buffer of 10 rounds to 15 — only grid-aligned slots tested', async () => {
    const repo = createTestRepo(db);

    // Book A: 09:00–09:45. Buffer 10 rounds to 15. Locks {08:45, 09:00, 09:15, 09:30}.
    const bookingA = await repo.bookSlot({
      vehicleId: VEHICLE_10,
      startTime: testDate(9, 0),
      endTime: testDate(9, 45),
      ...TEST_CUSTOMER,
      idempotencyKey: 'sub-gran-booking-a',
      minimumMinutesBetweenBookings: 10,
    });
    expect(bookingA.status).toBe('CONFIRMED');

    // 09:45: lockStart = 09:30 (using rounded buffer 15), 09:30 is in A's slots → CONFLICT
    const withinBuffer = await repo.bookSlot({
      vehicleId: VEHICLE_10,
      startTime: testDate(9, 45),
      endTime: testDate(10, 30),
      ...TEST_CUSTOMER,
      idempotencyKey: 'sub-gran-at-09-45',
      minimumMinutesBetweenBookings: 10,
    });
    expect(withinBuffer.status).toBe('CONFLICT');

    // 10:00: lockStart = 09:45, not in A's slots → CONFIRMED
    const atBoundary = await repo.bookSlot({
      vehicleId: VEHICLE_10,
      startTime: testDate(10, 0),
      endTime: testDate(10, 45),
      ...TEST_CUSTOMER,
      idempotencyKey: 'sub-gran-at-10-00',
      minimumMinutesBetweenBookings: 10,
    });
    expect(atBoundary.status).toBe('CONFIRMED');
  });
});
