import {
  fromB64u,
  toB64u,
  vaultChannelSchema,
  vaultPasswordSchema,
  vaultSetupSchema,
} from '@televault/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { ApiError } from '../errors';
import { blobBytes, jsonBody, parse, toBlob } from '../db';
import { requireSetupSecret } from '../setup-secret';

export const vault = new Hono<AppEnv>();

/** Public: KDF salt and params, or {initialized:false}. */
vault.get('/params', async (c) => {
  const row = await c.env.DB.prepare('SELECT kdf_salt, kdf_params FROM vault WHERE id = 1').first<{
    kdf_salt: unknown;
    kdf_params: string;
  }>();
  if (!row) return c.json({ initialized: false });
  return c.json({
    initialized: true,
    kdfSalt: toB64u(blobBytes(row.kdf_salt)),
    kdfParams: JSON.parse(row.kdf_params) as unknown,
  });
});

/** One-time: creates the vault row. Refused once a vault exists. Also requires SETUP_SECRET. */
vault.post('/setup', async (c) => {
  const body = parse(vaultSetupSchema, await jsonBody(c.req.raw));
  await requireSetupSecret(c, body.setupSecret);
  const existing = await c.env.DB.prepare('SELECT id FROM vault WHERE id = 1').first();
  if (existing) throw new ApiError(409, 'already_initialized', 'A vault already exists.');

  try {
    await c.env.DB.prepare(
      `INSERT INTO vault (id, kdf_salt, kdf_params, mk_wrapped_pdk, mk_wrapped_rk, auth_hash,
                          recovery_auth_hash, tg_channel_id, tg_access_hash, rev_counter, created_at)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    )
      .bind(
        toBlob(fromB64u(body.kdfSalt)),
        JSON.stringify(body.kdfParams),
        toBlob(fromB64u(body.mkWrappedPdk)),
        toBlob(fromB64u(body.mkWrappedRk)),
        toBlob(fromB64u(body.authHash)),
        toBlob(fromB64u(body.recoveryAuthHash)),
        body.tgChannelId ?? null,
        body.tgAccessHash ?? null,
        Date.now(),
      )
      .run();
  } catch {
    // Lost a race with another setup call: the primary key (id = 1) refused the second row.
    throw new ApiError(409, 'already_initialized', 'A vault already exists.');
  }
  return c.json({ ok: true }, 201);
});

/** Wrapped master key (password wrap) and Telegram channel info. */
vault.get('/keys', async (c) => {
  const row = await c.env.DB.prepare(
    'SELECT mk_wrapped_pdk, tg_channel_id, tg_access_hash FROM vault WHERE id = 1',
  ).first<{
    mk_wrapped_pdk: unknown;
    tg_channel_id: string | null;
    tg_access_hash: string | null;
  }>();
  if (!row) throw new ApiError(404, 'not_initialized', 'No vault.');
  return c.json({
    mkWrappedPdk: toB64u(blobBytes(row.mk_wrapped_pdk)),
    tgChannelId: row.tg_channel_id,
    tgAccessHash: row.tg_access_hash,
  });
});

/** Recovery flow, step 1 (authenticated with the recovery token): fetch the RK-wrapped master key. */
vault.get('/recover', async (c) => {
  const row = await c.env.DB.prepare('SELECT mk_wrapped_rk FROM vault WHERE id = 1').first<{
    mk_wrapped_rk: unknown;
  }>();
  if (!row) throw new ApiError(404, 'not_initialized', 'No vault.');
  return c.json({ mkWrappedRk: toB64u(blobBytes(row.mk_wrapped_rk)) });
});

async function setPassword(db: D1Database, body: ReturnType<typeof parsePassword>) {
  await db
    .prepare(
      'UPDATE vault SET kdf_salt = ?, kdf_params = ?, mk_wrapped_pdk = ?, auth_hash = ? WHERE id = 1',
    )
    .bind(
      toBlob(fromB64u(body.kdfSalt)),
      JSON.stringify(body.kdfParams),
      toBlob(fromB64u(body.mkWrappedPdk)),
      toBlob(fromB64u(body.authHash)),
    )
    .run();
}
const parsePassword = (raw: unknown) => parse(vaultPasswordSchema, raw);

/** Recovery flow, step 2 (recovery token): set a new password wrap + auth hash. */
vault.post('/recover', async (c) => {
  await setPassword(c.env.DB, parsePassword(await jsonBody(c.req.raw)));
  return c.json({ ok: true });
});

/** Change password: new mk_wrapped_pdk + auth_hash. No file is re-encrypted. */
vault.put('/password', async (c) => {
  await setPassword(c.env.DB, parsePassword(await jsonBody(c.req.raw)));
  return c.json({ ok: true });
});

vault.put('/channel', async (c) => {
  const body = parse(vaultChannelSchema, await jsonBody(c.req.raw));
  await c.env.DB.prepare('UPDATE vault SET tg_channel_id = ?, tg_access_hash = ? WHERE id = 1')
    .bind(body.tgChannelId, body.tgAccessHash)
    .run();
  return c.json({ ok: true });
});
