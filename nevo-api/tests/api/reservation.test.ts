import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { addDays } from 'date-fns';
import type { Kysely } from 'kysely';
import type { Database } from '../../app/models/index.js';
import type { FastifyInstance } from 'fastify';
import { createTestDb, buildTestServer, insertTestVehicle, cleanupVehicle } from './helpers.js';

const VEHICLE_ID = 'api-res-test-v1';
const VEHICLE_TYPE = 'api_res_test_type';
const LOCATION = 'api_res_test_location';

// 5 days from now in UTC, vehicle available every day of the week
const testDay = addDays(new Date(), 5);
const testDayUTC = new Date(
  Date.UTC(testDay.getUTCFullYear(), testDay.getUTCMonth(), testDay.getUTCDate())
);
const dateStr = testDayUTC.toISOString().slice(0, 10);

function makePayload(hour: number) {
  const slotDateTime = `${dateStr}T${String(hour).padStart(2, '0')}:00:00Z`;
  return {
    vehicleType: VEHICLE_TYPE,
    location: LOCATION,
    startDateTime: slotDateTime,
    durationMins: 45,
    customerName: 'Test User',
    customerEmail: 'test@example.com',
    customerPhone: '+1234567890',
  };
}

describe('POST /api/reservations', () => {
  let db: Kysely<Database>;
  let server: FastifyInstance;

  beforeAll(async () => {
    db = createTestDb();
    await insertTestVehicle(db, VEHICLE_ID, {
      type: VEHICLE_TYPE,
      location: LOCATION,
      available_days: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
      available_from_time: '08:00',
      available_to_time: '18:00',
      minimum_minutes_between_bookings: 15,
    });
    server = await buildTestServer(db);
  });

  afterAll(async () => {
    await server.close();
    await cleanupVehicle(db, VEHICLE_ID);
    await db.destroy();
  });

  // Each test uses a distinct hour slot to avoid inter-test conflicts on the same vehicle.

  it('returns 201 with reservation on a valid booking', async () => {
    const response = await server.inject({
      method: 'POST',
      url: '/api/reservations',
      payload: { ...makePayload(9), idempotencyKey: 'res-test-key-1' },
    });

    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.reservation).toBeDefined();
    expect(body.reservation.vehicleId).toBe(VEHICLE_ID);
    expect(body.reservation.idempotencyKey).toBe('res-test-key-1');
  });

  it('returns 201 with the original reservation on duplicate idempotencyKey', async () => {
    const first = await server.inject({
      method: 'POST',
      url: '/api/reservations',
      payload: { ...makePayload(11), idempotencyKey: 'res-test-key-idem' },
    });
    expect(first.statusCode).toBe(201);
    const firstRes = first.json().reservation;

    const second = await server.inject({
      method: 'POST',
      url: '/api/reservations',
      payload: { ...makePayload(11), idempotencyKey: 'res-test-key-idem' },
    });
    expect(second.statusCode).toBe(201);
    const secondRes = second.json().reservation;

    // Same reservation returned — not a second booking
    expect(secondRes.id).toBe(firstRes.id);
  });

  it('returns 422 when the same slot is booked with a different idempotencyKey', async () => {
    // First booking at 13:00 succeeds
    const first = await server.inject({
      method: 'POST',
      url: '/api/reservations',
      payload: { ...makePayload(13), idempotencyKey: 'res-test-conflict-a' },
    });
    expect(first.statusCode).toBe(201);

    // Second booking for same slot, different key — all candidates taken
    const second = await server.inject({
      method: 'POST',
      url: '/api/reservations',
      payload: { ...makePayload(13), idempotencyKey: 'res-test-conflict-b' },
    });
    expect(second.statusCode).toBe(422);
    const body = second.json();
    expect(body.error.code).toBe('NO_AVAILABILITY');
  });

  it('returns 400 when startDateTime lacks Z suffix', async () => {
    const response = await server.inject({
      method: 'POST',
      url: '/api/reservations',
      payload: {
        ...makePayload(15),
        startDateTime: `${dateStr}T15:00:00`,
        idempotencyKey: 'res-test-notz',
      },
    });

    expect(response.statusCode).toBe(400);
    const body = response.json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });

  it('concurrent booking attempts — exactly one succeeds', async () => {
    const startTime = `${dateStr}T10:00:00Z`;

    const [responseA, responseB] = await Promise.all([
      server.inject({
        method: 'POST',
        url: '/api/reservations',
        payload: {
          vehicleType: VEHICLE_TYPE,
          location: LOCATION,
          startDateTime: startTime,
          durationMins: 45,
          customerName: 'User A',
          customerEmail: 'a@test.com',
          customerPhone: '+12345678901',
          idempotencyKey: 'concurrent-api-001',
        },
      }),
      server.inject({
        method: 'POST',
        url: '/api/reservations',
        payload: {
          vehicleType: VEHICLE_TYPE,
          location: LOCATION,
          startDateTime: startTime,
          durationMins: 45,
          customerName: 'User B',
          customerEmail: 'b@test.com',
          customerPhone: '+12345678902',
          idempotencyKey: 'concurrent-api-002',
        },
      }),
    ]);

    const statuses = [responseA.statusCode, responseB.statusCode].sort();
    expect(statuses).toEqual([201, 422]);

    const reservations = await db
      .selectFrom('reservations')
      .selectAll()
      .where('vehicle_id', '=', VEHICLE_ID)
      .where('start_time', '=', new Date(startTime))
      .execute();
    expect(reservations).toHaveLength(1);
  });

  it('returns 400 when durationMins is not a multiple of slotGranularityMinutes', async () => {
    const response = await server.inject({
      method: 'POST',
      url: '/api/reservations',
      payload: { ...makePayload(9), durationMins: 37, idempotencyKey: 'res-test-badmins' },
    });

    expect(response.statusCode).toBe(400);
    const body = response.json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });
});
