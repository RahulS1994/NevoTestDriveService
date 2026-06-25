import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { addDays, addMinutes } from 'date-fns';
import type { Kysely } from 'kysely';
import type { Database } from '../../app/models/index.js';
import { getDayKey } from '../../app/services/days.js';
import { selectCandidates } from '../../app/services/candidateSelector.js';
import type { Logger } from '../../app/utils/logger.js';
import {
  createTestDb,
  createTestRepo,
  insertTestVehicle,
  cleanupVehicle,
  TEST_CUSTOMER,
  SLOT_GRANULARITY,
} from './helpers.js';

const noopLogger: Logger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  child: () => noopLogger,
};

const VEHICLE_IDS = ['dist-v1', 'dist-v2', 'dist-v3'];
const VEHICLE_TYPE = 'distribution_test_type';
const LOCATION = 'distribution_test_location';

// Near-future date so bookings fall within the candidate query's [now(), now() + 14 days) window.
const testDay = addDays(new Date(), 2);
const testDayUTC = new Date(
  Date.UTC(testDay.getUTCFullYear(), testDay.getUTCMonth(), testDay.getUTCDate())
);
const dayKey = getDayKey(testDayUTC);
const dateStr = testDayUTC.toISOString().slice(0, 10); // 'YYYY-MM-DD'

function bookingStart(hour: number): Date {
  return new Date(
    Date.UTC(
      testDayUTC.getUTCFullYear(),
      testDayUTC.getUTCMonth(),
      testDayUTC.getUTCDate(),
      hour,
      0,
      0
    )
  );
}

describe('distribution', () => {
  let db: Kysely<Database>;

  beforeAll(async () => {
    db = createTestDb();
    for (const id of VEHICLE_IDS) {
      await insertTestVehicle(db, id, {
        type: VEHICLE_TYPE,
        location: LOCATION,
        available_days: [dayKey],
        available_from_time: '08:00',
        available_to_time: '18:00',
        minimum_minutes_between_bookings: 15,
      });
    }
  });

  afterAll(async () => {
    for (const id of VEHICLE_IDS) {
      await cleanupVehicle(db, id);
    }
    await db.destroy();
  });

  it('distributes 6 bookings evenly — exactly 2 per vehicle', async () => {
    const repo = createTestRepo(db);
    // 6 bookings across 3 vehicles, 1 hour apart (45 min duration + 15 min buffer = no overlap)
    const hours = [9, 10, 11, 12, 13, 14];
    const reservedVehicleIds: string[] = [];

    for (const hour of hours) {
      const startTime = bookingStart(hour);
      const endTime = addMinutes(startTime, 45);

      // selectCandidates applies utilisation-rate ranking — least-utilised vehicle is first
      const candidates = await selectCandidates(
        { vehicleType: VEHICLE_TYPE, location: LOCATION, startTime, durationMins: 45, slotGranularityMinutes: SLOT_GRANULARITY },
        repo,
        noopLogger,
      );

      expect(candidates).toHaveLength(3);

      const result = await repo.bookSlot({
        vehicleId: candidates[0].id,
        startTime,
        endTime,
        ...TEST_CUSTOMER,
        idempotencyKey: `dist-${dateStr}-h${hour}`,
        minimumMinutesBetweenBookings: 15,
      });

      expect(result.status).toBe('CONFIRMED');
      if (result.status === 'CONFIRMED') {
        reservedVehicleIds.push(result.reservation.vehicleId);
      }
    }

    const counts = Object.fromEntries(VEHICLE_IDS.map((id) => [id, 0]));
    for (const vid of reservedVehicleIds) {
      counts[vid]++;
    }

    // With least-loaded ordering and v.id ASC tiebreaker, the sequence is
    // v1, v2, v3, v1, v2, v3 — each vehicle gets exactly 2 bookings.
    for (const id of VEHICLE_IDS) {
      expect(counts[id], `vehicle ${id} should have exactly 2 bookings`).toBe(2);
    }
  });
});
