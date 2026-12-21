// Load .env from the project root without overriding variables already set in the shell.
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';

const envPath = process.env.ENV_FILE || fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envPath)) {
  const parsed = parseEnv(readFileSync(envPath, 'utf8'));
  for (const [k, v] of Object.entries(parsed)) {
    if (process.env[k] === undefined) process.env[k] = v;
  }
}
