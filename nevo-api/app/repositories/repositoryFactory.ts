import type { Kysely } from 'kysely';
import type { Database } from '../models/index.js';
import type { Config } from '../utils/index.js';
import type { ReservationRepository } from './ReservationRepository.js';
import { SlotLockRepository } from './SlotLockRepository.js';

function assertNever(x: never): never {
  throw new Error(`Unhandled repository implementation: ${String(x)}`);
}

// To add a new backend: implement ReservationRepository, add a Literal to ConfigSchema's union
// in app/utils/schema.ts, add a case here. See journal.md Decision 1.
export function createReservationRepository(
  db: Kysely<Database>,
  config: Config
): ReservationRepository {
  switch (config.repository.implementation) {
    case 'postgres-slot-lock':
      // config.slotGranularityMinutes is always a number; cast resolves TypeBox's internal TLiteralValue type
      return new SlotLockRepository(db, config.slotGranularityMinutes as number);
    default:
      return assertNever(config.repository.implementation as never);
  }
}
