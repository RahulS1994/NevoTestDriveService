import type { FastifyPluginAsync } from 'fastify';
import type { ReservationRepository } from '../repositories/ReservationRepository.js';
import type { Config } from '../utils/index.js';
import { ReservationRequestSchema, ReservationResponseSchema } from './schemas/reservation.schema.js';
import { makeReservationHandler } from '../handlers/reservation.handler.js';

interface RouteOptions {
  repo: ReservationRepository;
  config: Config;
}

const reservationRoute: FastifyPluginAsync<RouteOptions> = async (server, opts) => {
  server.route({
    method: 'POST',
    url: '/api/reservations',
    schema: { body: ReservationRequestSchema, response: { 201: ReservationResponseSchema } },
    handler: makeReservationHandler(opts.repo, opts.config.slotGranularityMinutes as number),
  });
};

export default reservationRoute;
