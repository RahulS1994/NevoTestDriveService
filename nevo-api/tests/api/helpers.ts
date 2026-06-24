import 'dotenv/config';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import type { Database } from '../../app/models/index.js';
import { SlotLockRepository } from '../../app/repositories/SlotLockRepository.js';
import { registerErrorHandler } from '../../app/exceptions/errorHandler.js';
import routes from '../../app/routes/index.js';
import type { Config } from '../../app/utils/index.js';

const SLOT_GRANULARITY = 15;

export function createTestDb(): Kysely<Database> {
  return new Kysely<Database>({
    dialect: new PostgresDialect({
      pool: new Pool({ connectionString: process.env.DATABASE_URL }),
    }),
  });
}

const testConfig: Config = {
  port: 3000,
  repository: { implementation: 'postgres-slot-lock' },
  postgres: { connectionString: process.env.DATABASE_URL ?? '' },
  logLevel: 'info',
  slotGranularityMinutes: SLOT_GRANULARITY,
};

export async function buildTestServer(db: Kysely<Database>): Promise<FastifyInstance> {
  const repo = new SlotLockRepository(db, SLOT_GRANULARITY);
  const server = Fastify({ logger: false });

  registerErrorHandler(server);
  await server.register(cors, { origin: true });
  server.register(routes, { repo, config: testConfig });

  await server.ready();
  return server;
}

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
      available_days: overrides.available_days ?? ['mon', 'tue', 'wed', 'thu', 'fri'],
      minimum_minutes_between_bookings: overrides.minimum_minutes_between_bookings ?? 15,
    })
    .execute();
}

export async function cleanupVehicle(db: Kysely<Database>, vehicleId: string): Promise<void> {
  await db.deleteFrom('slot_locks').where('vehicle_id', '=', vehicleId).execute();
  await db.deleteFrom('reservations').where('vehicle_id', '=', vehicleId).execute();
  await db.deleteFrom('vehicles').where('id', '=', vehicleId).execute();
}
