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
  vehicleType: string;
  location: string;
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
  const requestStart = Date.now();

  if (candidates.length === 0) {
    logger.warn({
      event: 'booking.vehicle_not_found',
      vehicleType: params.vehicleType,
      location: params.location,
    }, 'no vehicles found for type and location');
    throw new NoAvailabilityError('No vehicles available for the requested type and time');
  }

  logger.info({
    event: 'booking.attempt',
    vehicleType: params.vehicleType,
    location: params.location,
    durationMins: params.durationMins,
    candidateCount: candidates.length,
  }, 'booking attempt started');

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
      }, logger);

      if (result.status === 'CONFIRMED') {
        logger.info({
          event: 'booking.confirmed',
          vehicleId: candidate.id,
          vehicleType: params.vehicleType,
          location: params.location,
          durationMins: params.durationMins,
          candidateCount: candidates.length,
          attemptNumber: attempts + 1,
          reservationId: result.reservation.id,
          durationMs: Date.now() - requestStart,
        }, 'booking confirmed');
        return result.reservation;
      }

      if (result.status === 'CONFLICT') {
        logger.debug({
          event: 'slot_lock.conflict',
          vehicleId: candidate.id,
          attemptNumber: attempts + 1,
        }, 'slot conflict on candidate');
        break;
      }

      if (result.status === 'RETRY_SAME') {
        // Deadlock — slot may still be free; retry this candidate after backoff.
        // See journal.md Decision 1 addendum.
        logger.warn({
          event: 'slot_lock.deadlock_retry',
          vehicleId: candidate.id,
          attempt: attempts,
          backoffMs: result.backoffMs,
        }, 'deadlock detected, retrying');
        await sleep(result.backoffMs);
        attempts++;
      }
    }
  }

  // Candidates were found but every slot was taken — slot race condition, not missing inventory.
  // See technical-design-document.md section 6 (409 vs 422 distinction).
  logger.warn({
    event: 'booking.no_availability',
    vehicleType: params.vehicleType,
    location: params.location,
    candidateCount: candidates.length,
    durationMs: Date.now() - requestStart,
  }, 'all candidates exhausted');
  throw new NoAvailabilityError('All available vehicles for this slot are currently taken');
}
