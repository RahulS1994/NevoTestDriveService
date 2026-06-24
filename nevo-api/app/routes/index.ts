import type { FastifyPluginAsync } from 'fastify';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import type { Database } from '../models/index.js';
import type { ReservationRepository } from '../repositories/ReservationRepository.js';
import type { Config } from '../utils/index.js';
import availabilityRoute from './availability.route.js';
import reservationRoute from './reservation.route.js';

export interface RouteOptions {
  repo: ReservationRepository;
  config: Config;
  db: Kysely<Database>;
}

const routes: FastifyPluginAsync<RouteOptions> = async (server, opts) => {
  server.get('/healthz', async () => ({
    status: 'ok',
    uptime: process.uptime(),
  }));

  server.get('/readyz', async (_request, reply) => {
    try {
      await sql`SELECT 1`.execute(opts.db);
      return { status: 'ok', db: 'connected', uptime: process.uptime() };
    } catch (err) {
      reply.status(503);
      return {
        status: 'degraded',
        db: 'unreachable',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  server.register(availabilityRoute, opts);
  server.register(reservationRoute, opts);
};

export default routes;
