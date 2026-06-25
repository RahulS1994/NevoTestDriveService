import pino from 'pino';
import type { Config } from './schema.js';

export interface Logger {
  info(objOrMsg: object | string, msg?: string): void;
  warn(objOrMsg: object | string, msg?: string): void;
  error(objOrMsg: object | string, msg?: string): void;
  debug(objOrMsg: object | string, msg?: string): void;
  child(bindings: Record<string, unknown>): Logger;
}

export function createLogger(level: Config['logLevel']): Logger {
  return pino({
    level,
    transport:
      process.env.NODE_ENV !== 'production'
        ? { target: 'pino-pretty', options: { colorize: true } }
        : undefined,
    base: { service: 'nevo-api' },
    serializers: {
      req: (req: Record<string, unknown>) => ({
        requestId: req['id'],
        method: req['method'],
        url: req['url'],
      }),
      res: (res: Record<string, unknown>) => ({
        statusCode: res['statusCode'],
      }),
    },
  }) as Logger;
}
