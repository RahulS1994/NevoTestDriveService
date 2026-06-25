import 'dotenv/config';
import Fastify, { type FastifyBaseLogger } from 'fastify';
import cors from '@fastify/cors';
import { appConfig, createLogger, createDb, verifyImmutableConfig } from './utils/index.js';
import { createReservationRepository } from './repositories/repositoryFactory.js';
import { registerErrorHandler } from './exceptions/errorHandler.js';
import routes from './routes/index.js';

async function start(): Promise<void> {
  const config = appConfig;
  const logger = createLogger(config.logLevel);
  const db = createDb(config);

  await verifyImmutableConfig(db, config, logger);

  logger.info({
    event: 'deployment_guard.passed',
    repositoryImplementation: config.repository.implementation,
    slotGranularityMinutes: config.slotGranularityMinutes,
  }, 'immutable config verified');

  const repo = createReservationRepository(db, config);
  const server = Fastify({
    logger: logger as unknown as FastifyBaseLogger,
  });

  // setErrorHandler on root scope applies to all child route scopes.
  registerErrorHandler(server);
  const allowedOrigins = (process.env.CORS_ORIGINS ?? '').split(',').filter(Boolean);
  await server.register(cors, { origin: allowedOrigins.length ? allowedOrigins : true });

  if (process.env.NODE_ENV !== 'production') {
    await server.register(import('@fastify/swagger'), {
      openapi: {
        info: {
          title: 'Nevo Test Drive API',
          version: '1.0.0',
          description: 'Test drive slot booking service',
        },
      },
    });
    await server.register(import('@fastify/swagger-ui'), {
      routePrefix: '/docs',
      uiConfig: { docExpansion: 'full' },
    });
  }

  server.register(routes, { repo, config, db });

  await server.listen({ port: config.port, host: '0.0.0.0' });

  logger.info({
    event: 'server.start',
    port: config.port,
    nodeEnv: process.env.NODE_ENV ?? 'development',
    repositoryImplementation: config.repository.implementation,
    slotGranularityMinutes: config.slotGranularityMinutes,
  }, 'server started');
}

start().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
