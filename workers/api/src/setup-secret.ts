import { timingSafeEqual, utf8 } from '@televault/shared';
import type { Context } from 'hono';
import { isBlocked, recordFailure } from './auth';
import type { AppEnv } from './env';
import { ApiError } from './errors';

export const SETUP_SECRET_MIN_LENGTH = 16;

/**
 * Gate for the two public setup endpoints. Refuses to run at all with a missing or short secret
 * (so a forgotten variable can never leave setup open), compares in constant time, and rate
 * limits wrong guesses per IP using the same table as login failures.
 */
export async function requireSetupSecret(c: Context<AppEnv>, given: string): Promise<void> {
  const secret = c.env.SETUP_SECRET;
  if (!secret || secret.length < SETUP_SECRET_MIN_LENGTH) {
    throw new ApiError(
      503,
      'not_configured',
      `Set SETUP_SECRET to a random string of at least ${SETUP_SECRET_MIN_LENGTH} characters.`,
    );
  }
  const key = `setup:${c.req.header('CF-Connecting-IP') ?? 'unknown'}`;
  const now = Math.floor(Date.now() / 1000);
  if (await isBlocked(c.env.DB, key, now)) {
    throw new ApiError(429, 'rate_limited', 'Too many failed attempts. Try again later.');
  }
  if (!timingSafeEqual(utf8(given), utf8(secret))) {
    await recordFailure(c.env.DB, key, now);
    throw new ApiError(403, 'forbidden', 'Invalid setup secret.');
  }
}
