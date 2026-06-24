import type { FastifyInstance } from 'fastify';
import { ValidationError, ConflictError, NoAvailabilityError } from './errors.js';

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ValidationError) {
      return reply.status(400).send({
        error: { code: error.code, message: error.message, requestId: request.id },
      });
    }
    if (error instanceof ConflictError) {
      return reply.status(409).send({
        error: { code: error.code, message: error.message, requestId: request.id },
      });
    }
    if (error instanceof NoAvailabilityError) {
      return reply.status(422).send({
        error: { code: error.code, message: error.message, requestId: request.id },
      });
    }
    // Fastify schema validation errors carry statusCode 400
    if ('statusCode' in error && error.statusCode === 400) {
      return reply.status(400).send({
        error: { code: 'VALIDATION_ERROR', message: error.message, requestId: request.id },
      });
    }
    request.log.error({ err: error }, 'unexpected error');
    return reply.status(500).send({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred',
        requestId: request.id,
      },
    });
  });
}
