import type { FastifyRequest, FastifyReply, RouteHandlerMethod } from 'fastify';
import type { Static } from '@sinclair/typebox';
import { parseISO } from 'date-fns';
import { selectCandidates } from '../services/candidateSelector.js';
import { orchestrateBooking } from '../services/bookingOrchestrator.js';
import { ValidationError } from '../exceptions/errors.js';
import type { ReservationRepository } from '../repositories/ReservationRepository.js';
import { ReservationRequestSchema } from '../routes/schemas/reservation.schema.js';

type ReservationBody = Static<typeof ReservationRequestSchema>;

export function makeReservationHandler(
  repo: ReservationRepository,
  slotGranularityMinutes: number
): RouteHandlerMethod {
  return async function (request: FastifyRequest, reply: FastifyReply) {
    const {
      vehicleType,
      location,
      startDateTime,
      durationMins,
      customerName,
      customerEmail,
      customerPhone,
      idempotencyKey,
    } = request.body as ReservationBody;

    // Non-grid-aligned durations produce broken slot keys that bypass conflict prevention.
    // See journal.md Decision 6 and technical-design-document.md section 5.2.
    if (durationMins % slotGranularityMinutes !== 0) {
      throw new ValidationError(
        `durationMins must be a positive multiple of ${slotGranularityMinutes}`
      );
    }

    const startTime = parseISO(startDateTime);

    request.log.info({ vehicleType, location, startDateTime, durationMins }, 'availability check requested');

    const candidates = await selectCandidates(
      { vehicleType, location, startTime, durationMins, slotGranularityMinutes },
      repo
    );

    request.log.info({ candidateCount: candidates.length, vehicleType, location }, 'candidates selected, attempting booking');

    const reservation = await orchestrateBooking(
      { startTime, durationMins, customerName, customerEmail, customerPhone, idempotencyKey },
      candidates,
      repo,
      request.log
    );

    request.log.info({ reservationId: reservation.id, vehicleId: reservation.vehicleId }, 'booking confirmed');

    return reply.status(201).send({ reservation });
  };
}
