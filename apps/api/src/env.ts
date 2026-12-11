import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = dirname(fileURLToPath(import.meta.url));
const apiRoot = resolve(currentDir, '..');
const repoRoot = resolve(currentDir, '../../..');
const webEnvPath = resolve(repoRoot, 'apps/web/.env');

// Load apps/api/.env first, then fallback to monorepo root .env.
// process.loadEnvFile preserves any variables already set in process.env.
for (const envPath of [resolve(apiRoot, '.env'), resolve(repoRoot, '.env')]) {
  if (existsSync(envPath)) {
    try {
      process.loadEnvFile(envPath);
    } catch {
      // Ignore unreadable env files in restricted environments
    }
  }
}

// If CLERK_PUBLISHABLE_KEY is unset on the API, mirror VITE_CLERK_PUBLISHABLE_KEY if present.
if (!process.env['CLERK_PUBLISHABLE_KEY'] && process.env['VITE_CLERK_PUBLISHABLE_KEY']) {
  process.env['CLERK_PUBLISHABLE_KEY'] = process.env['VITE_CLERK_PUBLISHABLE_KEY'];
}

if (!process.env['CLERK_PUBLISHABLE_KEY'] && existsSync(webEnvPath)) {
  try {
    const content = readFileSync(webEnvPath, 'utf8');
    const match = content.match(/^\s*VITE_CLERK_PUBLISHABLE_KEY\s*=\s*(.+)\s*$/m);
    const rawValue = match?.[1]?.trim().replace(/^(['"])(.*)\1$/, '$2');
    if (rawValue) {
      process.env['CLERK_PUBLISHABLE_KEY'] = rawValue;
    }
  } catch {
    // Ignore unreadable web env file
  }
}
