import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { addDays } from 'date-fns';
import type { Kysely } from 'kysely';
import type { Database } from '../../app/models/index.js';
import type { FastifyInstance } from 'fastify';
import { createTestDb, buildTestServer, insertTestVehicle, cleanupVehicle } from './helpers.js';

const VEHICLE_ID = 'api-avail-test-v1';
const VEHICLE_TYPE = 'api_avail_test_type';
const LOCATION = 'api_avail_test_location';

// 3 days from now in UTC, vehicle available every day of the week
const testDay = addDays(new Date(), 3);
const dateStr = new Date(
  Date.UTC(testDay.getUTCFullYear(), testDay.getUTCMonth(), testDay.getUTCDate())
)
  .toISOString()
  .slice(0, 10);
const validStartDateTime = `${dateStr}T09:00:00Z`;

describe('GET /api/availability', () => {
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

  it('returns 200 with date + slots array for a known vehicle type', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/api/availability',
      query: {
        location: LOCATION,
        vehicleType: VEHICLE_TYPE,
        startDateTime: validStartDateTime,
        durationMins: 45,
      },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body).toHaveProperty('date', dateStr);
    expect(Array.isArray(body.slots)).toBe(true);
    expect(body.slots.length).toBeGreaterThan(0);
    expect(body.slots[0]).toHaveProperty('time');
    expect(body.slots[0]).toHaveProperty('available');
    expect(typeof body.slots[0].available).toBe('boolean');
  });

  it('returns 400 when startDateTime lacks Z suffix', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/api/availability',
      query: {
        location: LOCATION,
        vehicleType: VEHICLE_TYPE,
        startDateTime: `${dateStr}T09:00:00`,
        durationMins: 45,
      },
    });

    expect(response.statusCode).toBe(400);
    const body = response.json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 200 with empty slots for an unknown vehicleType/location', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/api/availability',
      query: {
        location: 'nowhere',
        vehicleType: 'nonexistent_type',
        startDateTime: validStartDateTime,
        durationMins: 45,
      },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.slots).toEqual([]);
  });

  it('returns 400 when durationMins exceeds 120', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/api/availability',
      query: {
        location: LOCATION,
        vehicleType: VEHICLE_TYPE,
        startDateTime: validStartDateTime,
        durationMins: 121,
      },
    });

    expect(response.statusCode).toBe(400);
    const body = response.json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });

  it('does not return slots that cannot fit the full duration within operating hours', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/api/availability',
      query: {
        location: LOCATION,
        vehicleType: VEHICLE_TYPE,
        startDateTime: validStartDateTime,
        durationMins: 45,
      },
    });

    expect(response.statusCode).toBe(200);
    const times: string[] = response.json().slots.map((s: { time: string }) => s.time);

    // Last slot must be 17:15 (17:15 + 45min = 18:00 = availableToTime)
    expect(times[times.length - 1]).toBe('17:15');
    expect(times).not.toContain('17:30');
    expect(times).not.toContain('17:45');
  });

  it('returns 400 when durationMins is not a multiple of slotGranularityMinutes', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/api/availability',
      query: {
        location: LOCATION,
        vehicleType: VEHICLE_TYPE,
        startDateTime: validStartDateTime,
        durationMins: 20,
      },
    });

    expect(response.statusCode).toBe(400);
    const body = response.json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });
});
