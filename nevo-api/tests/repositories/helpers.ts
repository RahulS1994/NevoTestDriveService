import 'dotenv/config';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import type { Database } from '../../app/models/index.js';
import { SlotLockRepository } from '../../app/repositories/SlotLockRepository.js';

export const SLOT_GRANULARITY = 15;

export function createTestDb(): Kysely<Database> {
  return new Kysely<Database>({
    dialect: new PostgresDialect({
      pool: new Pool({ connectionString: process.env.DATABASE_URL }),
    }),
  });
}

export function createTestRepo(db: Kysely<Database>): SlotLockRepository {
  return new SlotLockRepository(db, SLOT_GRANULARITY);
}

/** UTC date anchored to a fixed future date so tests are time-independent. */
export function testDate(hour: number, minute = 0): Date {
  return new Date(`2027-03-15T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`);
}

export const TEST_CUSTOMER = {
  customerName: 'Test User',
  customerEmail: 'test@example.com',
  customerPhone: '+1234567890',
};

export async function insertTestVehicle(
  db: Kysely<Database>,
  id: string,
  overrides: Partial<{
    type: string;
    location: string;
    available_from_time: string;
    available_to_time: string;
    available_days: string[];
    minimum_minutes_between_bookings: number;
  }> = {}
): Promise<void> {
  await db
    .insertInto('vehicles')
    .values({
      id,
      type: overrides.type ?? 'test_type',
      location: overrides.location ?? 'test_location',
      available_from_time: overrides.available_from_time ?? '08:00',
      available_to_time: overrides.available_to_time ?? '18:00',
      available_days: overrides.available_days ?? ['mon', 'tue', 'wed', 'thur', 'fri'],
      minimum_minutes_between_bookings: overrides.minimum_minutes_between_bookings ?? 15,
    })
    .execute();
}

export async function cleanupVehicle(db: Kysely<Database>, vehicleId: string): Promise<void> {
  await db.deleteFrom('slot_locks').where('vehicle_id', '=', vehicleId).execute();
  await db.deleteFrom('reservations').where('vehicle_id', '=', vehicleId).execute();
  await db.deleteFrom('vehicles').where('id', '=', vehicleId).execute();
}
