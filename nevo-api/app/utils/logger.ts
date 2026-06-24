import pino from 'pino';
import type { Config } from './schema.js';

export interface Logger {
  info(meta: object, message: string): void;
  warn(meta: object, message: string): void;
  error(meta: object, message: string): void;
}

export function createLogger(level: Config['logLevel']): Logger {
  return pino({ level });
}
