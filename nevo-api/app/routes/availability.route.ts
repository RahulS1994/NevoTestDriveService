import type { FastifyPluginAsync } from 'fastify';
import type { ReservationRepository } from '../repositories/ReservationRepository.js';
import type { Config } from '../utils/index.js';
import { AvailabilityRequestSchema, AvailabilityResponseSchema } from './schemas/availability.schema.js';
import { makeAvailabilityHandler } from '../handlers/availability.handler.js';

interface RouteOptions {
  repo: ReservationRepository;
  config: Config;
}

const availabilityRoute: FastifyPluginAsync<RouteOptions> = async (server, opts) => {
  server.route({
    method: 'GET',
    url: '/api/availability',
    schema: { querystring: AvailabilityRequestSchema, response: { 200: AvailabilityResponseSchema } },
    handler: makeAvailabilityHandler(opts.repo, opts.config.slotGranularityMinutes as number),
  });
};

export default availabilityRoute;
