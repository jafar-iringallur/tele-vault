import {
  authTokenHash,
  deriveAuthToken,
  derivePasswordSecret,
  randomBytes,
  toB64u,
} from '@televault/shared';
import { describe, expect, it } from 'vitest';
import app from './index';
import type { Env } from './env';

/** Minimal in-memory stand-in for the D1 calls the skeleton makes. */
function fakeDb(
  vault: { auth_hash: ArrayBuffer; kdf_salt: ArrayBuffer; kdf_params: string } | null,
) {
  const failures = new Map<string, number>();
  return {
    prepare(sql: string) {
      let args: unknown[] = [];
      const stmt = {
        bind(...a: unknown[]) {
          args = a;
          return stmt;
        },
        async first() {
          if (sql.includes('FROM auth_failures')) {
            const n = failures.get(String(args[0]));
            return n === undefined ? null : { count: n };
          }
          if (sql.includes('AS h FROM vault')) return vault ? { h: vault.auth_hash } : null;
          if (sql.includes('kdf_salt')) return vault;
          return null;
        },
        async run() {
          if (sql.includes('INTO auth_failures')) {
            const ip = String(args[0]);
            failures.set(ip, (failures.get(ip) ?? 0) + 1);
          }
          return { success: true };
        },
      };
      return stmt;
    },
  } as unknown as D1Database;
}

const env = (db: D1Database): Env => ({
  DB: db,
  ALLOWED_ORIGIN: 'https://televault.pages.dev',
  SETUP_SECRET: 's',
  TG_BOT_TOKEN: '',
  TG_CHAT_ID: '',
});

describe('worker skeleton', () => {
  it('health is public', async () => {
    const res = await app.request('/health', {}, env(fakeDb(null)));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('vault params reports uninitialized, then the salt', async () => {
    const empty = await app.request('/v1/vault/params', {}, env(fakeDb(null)));
    expect(await empty.json()).toEqual({ initialized: false });

    const salt = randomBytes(16);
    const db = fakeDb({
      auth_hash: new ArrayBuffer(32),
      kdf_salt: salt.buffer as ArrayBuffer,
      kdf_params: JSON.stringify({ m: 256, t: 1, p: 1, v: 1 }),
    });
    const res = await app.request('/v1/vault/params', {}, env(db));
    expect(await res.json()).toEqual({
      initialized: true,
      kdfSalt: toB64u(salt),
      kdfParams: { m: 256, t: 1, p: 1, v: 1 },
    });
  });

  it('protected routes reject missing or wrong tokens, then rate-limit after 5 failures', async () => {
    const pdk = await derivePasswordSecret('a-long-master-password', randomBytes(16), {
      m: 256,
      t: 1,
      p: 1,
      v: 1,
    });
    const hash = await authTokenHash(await deriveAuthToken(pdk));
    const db = fakeDb({
      auth_hash: hash.buffer as ArrayBuffer,
      kdf_salt: new ArrayBuffer(16),
      kdf_params: '{}',
    });
    const e = env(db);
    const headers = { 'CF-Connecting-IP': '1.2.3.4' };

    for (let i = 0; i < 5; i++) {
      const res = await app.request('/v1/anything', { headers }, e);
      expect(res.status).toBe(401);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('unauthorized');
    }
    const blocked = await app.request('/v1/anything', { headers }, e);
    expect(blocked.status).toBe(429);
  });

  it('a valid token passes auth (then hits not-found for an unknown route)', async () => {
    const pdk = await derivePasswordSecret('a-long-master-password', randomBytes(16), {
      m: 256,
      t: 1,
      p: 1,
      v: 1,
    });
    const token = await deriveAuthToken(pdk);
    const hash = await authTokenHash(token);
    const db = fakeDb({
      auth_hash: hash.buffer as ArrayBuffer,
      kdf_salt: new ArrayBuffer(16),
      kdf_params: '{}',
    });
    const res = await app.request(
      '/v1/nothing-here',
      { headers: { Authorization: `Bearer ${toB64u(token)}` } },
      env(db),
    );
    expect(res.status).toBe(404);
  });

  it('only the configured origin is allowed by CORS', async () => {
    const res = await app.request(
      '/health',
      { headers: { Origin: 'https://televault.pages.dev' } },
      env(fakeDb(null)),
    );
    expect(res.headers.get('access-control-allow-origin')).toBe('https://televault.pages.dev');
    const other = await app.request(
      '/health',
      { headers: { Origin: 'https://evil.example' } },
      env(fakeDb(null)),
    );
    expect(other.headers.get('access-control-allow-origin')).not.toBe('https://evil.example');
  });
});

const NOCORS = () => ({ ...env(fakeDb(null)), ALLOWED_ORIGIN: undefined });

describe('cross-origin access and headers', () => {
  it('adds no CORS headers when ALLOWED_ORIGIN is unset', async () => {
    const res = await app.request(
      '/health',
      { headers: { Origin: 'https://evil.example' } },
      NOCORS(),
    );
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    const pre = await app.request(
      '/v1/vault/params',
      {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'GET' },
      },
      NOCORS(),
    );
    expect(pre.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('allows exactly the configured origin', async () => {
    const e = { ...env(fakeDb(null)), ALLOWED_ORIGIN: 'https://vault.example.com' };
    const ok = await app.request(
      '/health',
      { headers: { Origin: 'https://vault.example.com' } },
      e,
    );
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://vault.example.com');
    const bad = await app.request('/health', { headers: { Origin: 'https://evil.example' } }, e);
    expect(bad.headers.get('access-control-allow-origin')).not.toBe('https://evil.example');
  });

  it('allows the Android app origin without configuration', async () => {
    const res = await app.request(
      '/health',
      { headers: { Origin: 'https://localhost' } },
      NOCORS(),
    );
    expect(res.headers.get('access-control-allow-origin')).toBe('https://localhost');
  });

  it('sets no-store and nosniff on API responses', async () => {
    const res = await app.request('/health', {}, env(fakeDb(null)));
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });
});
