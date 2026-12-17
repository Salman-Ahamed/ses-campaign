import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ path: path.join(import.meta.dirname, '../.env'), quiet: true });

// Returns the named settings from .env, or says which ones are empty. Never prints a value.
export function readEnv<K extends string>(...keys: K[]): Record<K, string> {
  const missing = keys.filter((key) => !process.env[key]?.trim());
  if (missing.length > 0) throw new Error(`Missing in .env: ${missing.join(', ')}. See .env.example.`);
  return Object.fromEntries(keys.map((key) => [key, process.env[key]])) as Record<K, string>;
}
