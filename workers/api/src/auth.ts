import {
  AUTH_MAX_FAILURES,
  AUTH_WINDOW_SECONDS,
  fromB64u,
  sha256,
  timingSafeEqual,
} from '@televault/shared';
import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from './env';
import { blobBytes } from './db';
import { ApiError } from './errors';

/** Routes that work before a vault exists or before the client can derive a token. */
const PUBLIC_PATHS = new Set(['/v1/vault/params', '/v1/vault/setup', '/v1/tg/check', '/health']);

const windowStart = (nowSec: number) =>
  Math.floor(nowSec / AUTH_WINDOW_SECONDS) * AUTH_WINDOW_SECONDS;

export async function isBlocked(db: D1Database, ip: string, nowSec: number): Promise<boolean> {
  const row = await db
    .prepare('SELECT count FROM auth_failures WHERE ip = ? AND window_start = ?')
    .bind(ip, windowStart(nowSec))
    .first<{ count: number }>();
  return (row?.count ?? 0) >= AUTH_MAX_FAILURES;
}

export async function recordFailure(db: D1Database, ip: string, nowSec: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO auth_failures (ip, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT (ip, window_start) DO UPDATE SET count = count + 1`,
    )
    .bind(ip, windowStart(nowSec))
    .run();
}

function bearer(header: string | undefined): Uint8Array | null {
  const m = /^Bearer ([A-Za-z0-9_-]{1,128})$/.exec(header ?? '');
  if (!m) return null;
  try {
    return fromB64u(m[1]!);
  } catch {
    return null;
  }
}

/**
 * Bearer token = HKDF(PDK, "tv/auth/v1"), base64url. The Worker stores only SHA-256(token) and
 * compares in constant time. The recovery token is accepted only by POST /v1/vault/recover.
 */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  // /v1/public/* is share-link access: the link itself (and its password) is the credential.
  if (
    c.req.method === 'OPTIONS' ||
    PUBLIC_PATHS.has(c.req.path) ||
    c.req.path.startsWith('/v1/public/')
  )
    return next();

  const db = c.env.DB;
  const ip = c.req.header('CF-Connecting-IP') ?? 'unknown';
  const now = Math.floor(Date.now() / 1000);

  if (await isBlocked(db, ip, now)) {
    throw new ApiError(429, 'rate_limited', 'Too many failed attempts. Try again later.');
  }

  const token = bearer(c.req.header('Authorization'));
  const isRecover = c.req.path === '/v1/vault/recover';
  const column = isRecover ? 'recovery_auth_hash' : 'auth_hash';
  const row = await db
    .prepare(`SELECT ${column} AS h FROM vault WHERE id = 1`)
    .first<{ h: ArrayBuffer }>();

  const ok =
    token !== null && row !== null && timingSafeEqual(await sha256(token), blobBytes(row.h));
  if (!ok) {
    await recordFailure(db, ip, now);
    throw new ApiError(401, 'unauthorized', 'Invalid credentials.');
  }
  return next();
};
