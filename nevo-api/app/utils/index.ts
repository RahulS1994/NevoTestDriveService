import config from 'config';
import { Value } from '@sinclair/typebox/value';
import { ConfigSchema, type Config } from './schema.js';

function loadConfig(): Config {
  const raw = config.util.toObject() as Record<string, unknown>;

  // node-config gives env var overrides as strings; TypeBox literals expect correct types
  const coerced = raw as Record<string, unknown>;
  if (typeof coerced.port === 'string') coerced.port = parseInt(coerced.port, 10);
  if (typeof coerced.slotGranularityMinutes === 'string') {
    coerced.slotGranularityMinutes = parseInt(coerced.slotGranularityMinutes, 10);
  }

  const withDefaults = Value.Default(ConfigSchema, coerced);

  if (!Value.Check(ConfigSchema, withDefaults)) {
    const errors = [...Value.Errors(ConfigSchema, withDefaults)];
    throw new Error(
      `Invalid configuration:\n${errors.map((e) => `  ${e.path}: ${e.message}`).join('\n')}`
    );
  }
  return withDefaults as Config;
}

export const appConfig: Config = loadConfig();

export type { Config } from './schema.js';
export { createLogger, type Logger } from './logger.js';
export { createDb } from './db.js';
export { verifyImmutableConfig } from './deploymentGuard.js';
