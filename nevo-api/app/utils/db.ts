import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import type { Database } from '../models/index.js';
import type { Config } from './schema.js';

export function createDb(config: Config): Kysely<Database> {
  return new Kysely<Database>({
    dialect: new PostgresDialect({
      pool: new Pool({ connectionString: config.postgres.connectionString }),
    }),
  });
}
