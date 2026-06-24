import type { Kysely } from 'kysely';
import type { Database } from '../models/index.js';
import type { Config } from './schema.js';
import type { Logger } from './logger.js';

const IMMUTABLE_KEYS: Array<{ key: string; getValue: (c: Config) => string }> = [
  {
    key: 'repository.implementation',
    getValue: (c) => c.repository.implementation,
  },
  {
    key: 'slotGranularityMinutes',
    getValue: (c) => String(c.slotGranularityMinutes),
  },
];

export async function verifyImmutableConfig(
  db: Kysely<Database>,
  config: Config,
  logger: Logger
): Promise<void> {
  for (const { key, getValue } of IMMUTABLE_KEYS) {
    const value = getValue(config);

    const existing = await db
      .selectFrom('deployment_metadata')
      .select(['key', 'value'])
      .where('key', '=', key)
      .executeTakeFirst();

    if (!existing) {
      await db
        .insertInto('deployment_metadata')
        .values({ key, value, set_at: new Date() })
        .execute();
      logger.info({ key, value }, 'locked in deployment config on first startup');
    } else if (existing.value !== value) {
      throw new Error(
        `Config '${key}' is '${value}' but this deployment was initialized with ` +
          `'${existing.value}'. Changing this after data exists requires a real migration, ` +
          `not a config edit.`
      );
    }
  }
}
