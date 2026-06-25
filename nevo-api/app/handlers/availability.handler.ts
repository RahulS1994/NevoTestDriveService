import type { FastifyRequest, FastifyReply, RouteHandlerMethod } from 'fastify';
import type { Static } from '@sinclair/typebox';
import { checkAvailability } from '../services/availabilityService.js';
import { ValidationError } from '../exceptions/errors.js';
import type { ReservationRepository } from '../repositories/ReservationRepository.js';
import { AvailabilityRequestSchema } from '../routes/schemas/availability.schema.js';

type AvailabilityQuery = Static<typeof AvailabilityRequestSchema>;

export function makeAvailabilityHandler(
  repo: ReservationRepository,
  slotGranularityMinutes: number
): RouteHandlerMethod {
  return async function (request: FastifyRequest, _reply: FastifyReply) {
    const query = request.query as AvailabilityQuery;

    if (query.durationMins % slotGranularityMinutes !== 0) {
      throw new ValidationError(
        `durationMins must be a multiple of ${slotGranularityMinutes}`
      );
    }

    return checkAvailability(query, repo, slotGranularityMinutes, request.log);
  };
}
