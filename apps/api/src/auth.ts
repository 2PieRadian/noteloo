import { createClerkClient, getAuth, verifyToken } from '@clerk/fastify';
import type { FastifyRequest } from 'fastify';
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl?: string | null;
  mode: 'clerk' | 'dev';
}

const DEV_TOKEN_SECRET = process.env['DEV_AUTH_SECRET'] ?? 'noteloo-local-dev-secret-v1';
const CLERK_USER_CACHE_TTL_MS = 5 * 60 * 1000;
const clerkUserCache = new Map<string, { user: AuthUser; expiresAt: number }>();
const clerkClients = new Map<string, ReturnType<typeof createClerkClient>>();

function getClerkClient(secretKey: string): ReturnType<typeof createClerkClient> {
  let client = clerkClients.get(secretKey);
  if (!client) {
    client = createClerkClient({ secretKey });
    clerkClients.set(secretKey, client);
  }
  return client;
}

function readCookieToken(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      const val = part.slice(idx + 1).trim();
      if (!val) return null;
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
  }
  return null;
}

export function signDevToken(payload: { id: string; email: string; displayName: string }): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', DEV_TOKEN_SECRET).update(encoded).digest('base64url');
  return `dev.${encoded}.${sig}`;
}

export function verifyDevToken(token: string): AuthUser | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'dev') return null;
  const [, encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expected = createHmac('sha256', DEV_TOKEN_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      id: string;
      email: string;
      displayName: string;
    };
    if (!parsed.id || !parsed.email) return null;
    return { ...parsed, mode: 'dev' };
  } catch {
    return null;
  }
}

async function resolveClerkUser(
  userId: string,
  claims: Record<string, unknown>,
  client: ReturnType<typeof createClerkClient>,
): Promise<AuthUser> {
  const cached = clerkUserCache.get(userId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.user;
  }

  let email = typeof claims['email'] === 'string' ? claims['email'] : undefined;
  let displayName = typeof claims['name'] === 'string' ? claims['name'] : undefined;
  let avatarUrl: string | null = typeof claims['picture'] === 'string' ? claims['picture'] : null;

  if (!email || !displayName) {
    try {
      const clerkUser = await client.users.getUser(userId);
      const primaryEmail =
        clerkUser.emailAddresses.find((e) => e.id === clerkUser.primaryEmailAddressId)
          ?.emailAddress ?? clerkUser.emailAddresses[0]?.emailAddress;
      email = primaryEmail ?? email;
      const fullName = [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(' ').trim();
      displayName = fullName || clerkUser.username || email?.split('@')[0] || displayName;
      avatarUrl = clerkUser.imageUrl ?? avatarUrl;
    } catch {
      // Fallback only if Clerk Backend API is temporarily unreachable
    }
  }

  const user: AuthUser = {
    id: userId,
    email: email ?? `${userId}@noteloo.app`,
    displayName: displayName ?? 'Noteloo Creator',
    avatarUrl,
    mode: 'clerk',
  };

  if (email) {
    clerkUserCache.set(userId, { user, expiresAt: Date.now() + CLERK_USER_CACHE_TTL_MS });
  }
  return user;
}

export async function authenticateClerkRequest(
  request: FastifyRequest,
  clerkSecretKey: string,
  clerkPluginRegistered: boolean,
): Promise<AuthUser | null> {
  const authHeader = request.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : null;
  const token =
    bearerToken && !bearerToken.startsWith('dev.')
      ? bearerToken
      : readCookieToken(request.headers.cookie, '__session');

  if (token) {
    try {
      const clockSkewInMs = clerkSecretKey.startsWith('sk_test_') ? 300_000 : 60_000;
      const verified = await verifyToken(token, {
        secretKey: clerkSecretKey,
        clockSkewInMs,
      });
      if (verified.sub) {
        return resolveClerkUser(
          verified.sub,
          verified as Record<string, unknown>,
          getClerkClient(clerkSecretKey),
        );
      }
    } catch (err) {
      console.warn(
        '[noteloo-api] Clerk token verification failed:',
        err instanceof Error ? err.message : String(err),
      );
      return null;
    }
  }

  if (clerkPluginRegistered) {
    const auth = getAuth(request);
    if (!auth.isAuthenticated || !auth.userId) {
      return null;
    }
    const claims = (auth.sessionClaims ?? {}) as Record<string, unknown>;
    return resolveClerkUser(auth.userId, claims, request.clerk);
  }

  return null;
}

export async function authenticateRequest(
  request: FastifyRequest,
  clerkSecretKey?: string,
  clerkPluginRegistered = false,
): Promise<AuthUser | null> {
  if (clerkSecretKey) {
    return authenticateClerkRequest(request, clerkSecretKey, clerkPluginRegistered);
  }

  const authHeader = request.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;

  // Dev fallback token (only allowed when CLERK_SECRET_KEY is not enforcing Clerk)
  return verifyDevToken(token);
}
