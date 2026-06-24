import { addMinutes } from 'date-fns';
import { NoAvailabilityError } from '../exceptions/errors.js';
import type { ReservationRepository } from '../repositories/ReservationRepository.js';
import type { Reservation, Vehicle } from '../models/index.js';
import type { Logger } from '../utils/logger.js';

const MAX_DEADLOCK_RETRIES = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface BookingParams {
  startTime: Date;
  durationMins: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  idempotencyKey: string;
}

export async function orchestrateBooking(
  params: BookingParams,
  candidates: Vehicle[],
  repository: ReservationRepository,
  logger: Logger
): Promise<Reservation> {
  if (candidates.length === 0) {
    throw new NoAvailabilityError('No vehicles available for the requested type and time');
  }

  const endTime = addMinutes(params.startTime, params.durationMins);

  for (const candidate of candidates) {
    let attempts = 0;
    while (attempts < MAX_DEADLOCK_RETRIES) {
      const result = await repository.bookSlot({
        vehicleId: candidate.id,
        startTime: params.startTime,
        endTime,
        customerName: params.customerName,
        customerEmail: params.customerEmail,
        customerPhone: params.customerPhone,
        idempotencyKey: params.idempotencyKey,
        minimumMinutesBetweenBookings: candidate.minimumMinutesBetweenBookings,
      });

      if (result.status === 'CONFIRMED') {
        logger.info({ vehicleId: candidate.id }, 'booking confirmed');
        return result.reservation;
      }

      if (result.status === 'CONFLICT') {
        logger.info({ vehicleId: candidate.id }, 'slot conflict, trying next candidate');
        break;
      }

      if (result.status === 'RETRY_SAME') {
        // Deadlock — slot may still be free; retry this candidate after backoff.
        // See journal.md Decision 1 addendum.
        logger.warn(
          { vehicleId: candidate.id, backoffMs: result.backoffMs, attempt: attempts + 1 },
          'deadlock on slot insert, retrying'
        );
        await sleep(result.backoffMs);
        attempts++;
      }
    }
  }

  // Candidates were found but every slot was taken — slot race condition, not missing inventory.
  // See technical-design-document.md section 6 (409 vs 422 distinction).
  throw new NoAvailabilityError('All available vehicles for this slot are currently taken');
}
