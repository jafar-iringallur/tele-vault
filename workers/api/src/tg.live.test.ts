// Opt-in: real Telegram via a running `wrangler dev` with a fresh local DB.
// E2E_API_URL=http://localhost:8799 E2E_SETUP_SECRET=... pnpm --filter api test tg.live
import {
  createVault,
  derivePasswordSecret,
  deriveAuthToken,
  randomBytes,
  toB64u,
} from '@televault/shared';
import { describe, expect, it } from 'vitest';

const URL_ = process.env.E2E_API_URL;
const SECRET = process.env.E2E_SETUP_SECRET ?? '';

describe.skipIf(!URL_)('real Telegram through the Worker', () => {
  it('uploads, downloads (with range) and deletes', async () => {
    const v = await createVault('a-long-master-password', { m: 256, t: 1, p: 1, v: 1 });
    const setup = await fetch(`${URL_}/v1/vault/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setupSecret: SECRET,
        kdfSalt: toB64u(v.kdfSalt),
        kdfParams: v.kdfParams,
        mkWrappedPdk: toB64u(v.mkWrappedPdk),
        mkWrappedRk: toB64u(v.mkWrappedRk),
        authHash: toB64u(v.authHash),
        recoveryAuthHash: toB64u(v.recoveryAuthHash),
      }),
    });
    expect(setup.status).toBe(201);
    const pdk = await derivePasswordSecret('a-long-master-password', v.kdfSalt, v.kdfParams);
    const h = { Authorization: `Bearer ${toB64u(await deriveAuthToken(pdk))}` };

    const data = new Uint8Array(3_000_000);
    for (let i = 0; i < data.length; i += 65536)
      data.set(randomBytes(Math.min(65536, data.length - i)), i);
    const up = await fetch(`${URL_}/v1/tg/upload?name=018f0000-0000-7000-8000-0000000000aa.0.tv`, {
      method: 'POST',
      headers: h,
      body: data,
    });
    expect(up.status).toBe(201);
    const { msgId, fileId } = (await up.json()) as { msgId: number; fileId: string };

    const all = new Uint8Array(
      await (await fetch(`${URL_}/v1/tg/file?fileId=${fileId}`, { headers: h })).arrayBuffer(),
    );
    expect(Buffer.from(all).equals(Buffer.from(data))).toBe(true);
    const r = await fetch(`${URL_}/v1/tg/file?fileId=${fileId}`, {
      headers: { ...h, Range: 'bytes=10-19' },
    });
    const part = new Uint8Array(await r.arrayBuffer());
    // Telegram may ignore Range (200 full body); the client slices in that case.
    const slice = r.status === 206 ? part : part.slice(10, 20);
    expect(Buffer.from(slice).equals(Buffer.from(data.slice(10, 20)))).toBe(true);
    console.warn('range status', r.status);

    const del = await fetch(`${URL_}/v1/tg/delete`, {
      method: 'POST',
      headers: { ...h, 'Content-Type': 'application/json' },
      body: JSON.stringify({ msgIds: [msgId] }),
    });
    expect(del.status).toBe(200);
  }, 60_000);
});
