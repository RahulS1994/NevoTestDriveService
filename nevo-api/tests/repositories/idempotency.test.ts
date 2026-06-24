import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestDb, createTestRepo, insertTestVehicle, cleanupVehicle, testDate, TEST_CUSTOMER } from './helpers.js';
import type { Kysely } from 'kysely';
import type { Database } from '../../app/models/index.js';

const VEHICLE_ID = 'test-idempotency-v1';
const KEY = 'idempotency-test-key-abc123';

let db: Kysely<Database>;

beforeAll(async () => {
  db = createTestDb();
  await insertTestVehicle(db, VEHICLE_ID, { minimum_minutes_between_bookings: 15 });
});

afterAll(async () => {
  await cleanupVehicle(db, VEHICLE_ID);
  await db.destroy();
});

const bookingParams = {
  vehicleId: VEHICLE_ID,
  startTime: testDate(11, 0),
  endTime: testDate(11, 45),
  ...TEST_CUSTOMER,
  idempotencyKey: KEY,
  minimumMinutesBetweenBookings: 15,
};

describe('duplicate submission prevention', () => {
  it('sequential duplicate returns the same reservation', async () => {
    const repo = createTestRepo(db);

    const result1 = await repo.bookSlot(bookingParams);
    expect(result1.status).toBe('CONFIRMED');
    if (result1.status !== 'CONFIRMED') return;

    const result2 = await repo.bookSlot(bookingParams);
    expect(result2.status).toBe('CONFIRMED');
    if (result2.status !== 'CONFIRMED') return;

    expect(result1.reservation.id).toBe(result2.reservation.id);
  });

  it('concurrent duplicates both return the same reservation', async () => {
    const repo = createTestRepo(db);

    const [r1, r2] = await Promise.all([
      repo.bookSlot(bookingParams),
      repo.bookSlot(bookingParams),
    ]);

    expect(r1.status).toBe('CONFIRMED');
    expect(r2.status).toBe('CONFIRMED');
    if (r1.status !== 'CONFIRMED' || r2.status !== 'CONFIRMED') return;

    expect(r1.reservation.id).toBe(r2.reservation.id);
  });

  it('exactly one reservation row exists after duplicate submissions', async () => {
    const row = await db
      .selectFrom('reservations')
      .select(db.fn.count('id').as('count'))
      .where('idempotency_key', '=', KEY)
      .executeTakeFirstOrThrow();

    expect(Number(row.count)).toBe(1);
  });
});
