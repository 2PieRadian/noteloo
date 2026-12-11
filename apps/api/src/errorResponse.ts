export type ErrorSubsystem = 'database' | 'storage' | 'auth' | 'validation' | 'request' | 'server';

export interface ApiErrorPayload {
  error: string;
  detail?: string;
  code?: string;
  subsystem: ErrorSubsystem;
  hint?: string;
  path: string;
  method: string;
}

export interface ApiErrorContext {
  method: string;
  path: string;
  persistenceMode: 'postgres' | 'local';
  storageProvider: 'r2' | 'local';
  authMode: 'clerk' | 'dev';
}

interface ExtractedErrorInfo {
  messages: string[];
  code?: string;
  name?: string;
  statusCode?: number;
  isClerk: boolean;
}

const DB_NETWORK_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'CONNECT_TIMEOUT',
]);

const PG_ERROR_CODES = new Set([
  '28P01',
  '28000',
  '3D000',
  '42P01',
  '42703',
  '23503',
  '23505',
  '22P02',
  '08001',
  '08006',
]);

const STORAGE_ERROR_NAMES = new Set([
  'NoSuchBucket',
  'InvalidAccessKeyId',
  'SignatureDoesNotMatch',
  'AccessDenied',
  'CredentialsProviderError',
  'S3ServiceException',
]);

function extractErrorInfo(err: unknown): ExtractedErrorInfo {
  const messages: string[] = [];
  let code: string | undefined;
  let name: string | undefined;
  let statusCode: number | undefined;
  let isClerk = false;

  let current: unknown = err;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth++) {
    const rec = current as Record<string, unknown>;
    if (!name && typeof rec['name'] === 'string' && rec['name']) {
      name = rec['name'];
    }
    if (!code && typeof rec['code'] === 'string' && rec['code']) {
      code = rec['code'];
    } else if (!code && typeof rec['Code'] === 'string' && rec['Code']) {
      code = rec['Code'];
    }
    if (statusCode === undefined && typeof rec['statusCode'] === 'number') {
      statusCode = rec['statusCode'];
    }
    if (
      statusCode === undefined &&
      rec['$metadata'] &&
      typeof rec['$metadata'] === 'object' &&
      typeof (rec['$metadata'] as Record<string, unknown>)['httpStatusCode'] === 'number'
    ) {
      statusCode = (rec['$metadata'] as Record<string, unknown>)['httpStatusCode'] as number;
    }
    if (rec['clerkError'] === true || (typeof name === 'string' && /clerk/i.test(name))) {
      isClerk = true;
    }
    if (typeof rec['message'] === 'string' && rec['message'].trim()) {
      const msg = rec['message'].trim();
      if (!messages.includes(msg)) {
        messages.push(msg);
      }
    }
    current = rec['cause'];
  }

  return { messages, code, name, statusCode, isClerk };
}

function getDatabaseHint(code?: string): string {
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return 'PostgreSQL host could not be resolved. Check DATABASE_URL in .env / apps/api/.env (or leave DATABASE_URL blank to use local JSON file storage).';
  }
  if (
    code === 'ECONNREFUSED' ||
    code === 'ETIMEDOUT' ||
    code === 'CONNECT_TIMEOUT' ||
    code === 'ECONNRESET' ||
    code === 'EHOSTUNREACH' ||
    code === 'ENETUNREACH'
  ) {
    return 'Cannot reach PostgreSQL server. Verify Postgres is running and DATABASE_URL is reachable (or leave DATABASE_URL blank to use local JSON file storage).';
  }
  if (code === '28P01' || code === '28000') {
    return 'PostgreSQL authentication failed. Verify the username and password in DATABASE_URL.';
  }
  if (code === '3D000') {
    return 'PostgreSQL database does not exist. Create the database or fix the database name in DATABASE_URL.';
  }
  if (code === '42P01' || code === '42703') {
    return 'PostgreSQL schema table or column is missing. Run migrations against DATABASE_URL (pnpm db:migrate).';
  }
  return 'PostgreSQL database query failed. Check DATABASE_URL in .env / apps/api/.env and ensure migrations are applied (pnpm db:migrate), or leave DATABASE_URL blank for local JSON storage.';
}

function getStorageHint(storageProvider: 'r2' | 'local'): string {
  if (storageProvider === 'r2') {
    return 'Cloudflare R2 upload failed. Check R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_BUCKET_NAME in .env (or leave R2_* blank to use local storage).';
  }
  return 'Local asset storage failed while saving or reading the uploaded file.';
}

export function buildApiErrorResponse(
  err: unknown,
  context: ApiErrorContext,
): { status: number; body: ApiErrorPayload } {
  const info = extractErrorInfo(err);
  const rawStatus = info.statusCode ?? 500;
  const status = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
  const detail =
    info.messages.find((m) => !m.startsWith('Failed query:')) ??
    info.messages[0] ??
    'Unexpected server error';
  const isStoragePath = context.path.startsWith('/api/assets');
  const isStorageError =
    isStoragePath ||
    (info.name !== undefined && STORAGE_ERROR_NAMES.has(info.name)) ||
    (info.code !== undefined && STORAGE_ERROR_NAMES.has(info.code)) ||
    /r2\.cloudflarestorage\.com/i.test(detail);

  if (isStorageError && status >= 500) {
    const hint = getStorageHint(context.storageProvider);
    return {
      status,
      body: {
        error: `Storage upload failed${info.code ? ` (${info.code})` : ''}: ${detail}`,
        detail,
        ...(info.code ? { code: info.code } : {}),
        subsystem: 'storage',
        hint,
        path: context.path,
        method: context.method,
      },
    };
  }

  const hasDrizzleQueryPrefix = info.messages.some((m) => m.startsWith('Failed query:'));
  const isDbError =
    (info.code !== undefined && (DB_NETWORK_CODES.has(info.code) || PG_ERROR_CODES.has(info.code))) ||
    info.name === 'PostgresError' ||
    hasDrizzleQueryPrefix ||
    (status >= 500 && context.persistenceMode === 'postgres' && !info.isClerk);

  if (isDbError && status >= 500) {
    const hint = getDatabaseHint(info.code);
    return {
      status,
      body: {
        error: `Database error${info.code ? ` (${info.code})` : ''}: ${detail}`,
        detail,
        ...(info.code ? { code: info.code } : {}),
        subsystem: 'database',
        hint,
        path: context.path,
        method: context.method,
      },
    };
  }

  if (info.isClerk || (context.authMode === 'clerk' && /clerk/i.test(detail))) {
    const hint =
      'Clerk authentication failed. Verify CLERK_SECRET_KEY and CLERK_PUBLISHABLE_KEY in .env / apps/api/.env match VITE_CLERK_PUBLISHABLE_KEY.';
    return {
      status,
      body: {
        error: `Clerk auth error${info.code ? ` (${info.code})` : ''}: ${detail}`,
        detail,
        ...(info.code ? { code: info.code } : {}),
        subsystem: 'auth',
        hint,
        path: context.path,
        method: context.method,
      },
    };
  }

  if (status >= 400 && status < 500) {
    const hint =
      info.code === 'FST_ERR_CTP_BODY_TOO_LARGE' || status === 413
        ? 'Request body exceeds the 12 MB API limit. Try a smaller MIDI file or payload.'
        : undefined;
    return {
      status,
      body: {
        error: detail,
        detail,
        ...(info.code ? { code: info.code } : {}),
        subsystem: status === 400 ? 'validation' : 'request',
        ...(hint ? { hint } : {}),
        path: context.path,
        method: context.method,
      },
    };
  }

  return {
    status,
    body: {
      error: `Server error${info.code ? ` (${info.code})` : ''}: ${detail}`,
      detail,
      ...(info.code ? { code: info.code } : {}),
      subsystem: 'server',
      path: context.path,
      method: context.method,
    },
  };
}
