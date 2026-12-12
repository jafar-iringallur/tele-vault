/**
 * Opt-in end-to-end test against a running `wrangler dev` (real workerd + real D1).
 * Needs a FRESH local database (the vault can only be created once):
 *   rm -rf .wrangler/state && npx wrangler d1 migrations apply televault --local
 *   npx wrangler dev --port 8799      (with SETUP_SECRET in .dev.vars)
 *   E2E_API_URL=http://localhost:8799 E2E_SETUP_SECRET=... pnpm test
 */
import {
  createVault,
  decryptField,
  deriveAuthToken,
  deriveMetaKey,
  derivePasswordSecret,
  encryptField,
  fromB64u,
  randomBytes,
  toB64u,
  unwrapMasterKeyWithPassword,
  uuidv7,
} from '@televault/shared';
import { describe, expect, it } from 'vitest';

const BASE = process.env.E2E_API_URL;
const SECRET = process.env.E2E_SETUP_SECRET ?? '';
declare const process: { env: Record<string, string | undefined> };

describe.skipIf(!BASE)('live worker + D1', () => {
  it('setup, unlock, folders, files, sync, tombstone', async () => {
    const call = async (method: string, path: string, body?: unknown, token?: string) => {
      const res = await fetch(`${BASE}${path}`, {
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      return { status: res.status, json: text ? JSON.parse(text) : null };
    };

    expect((await call('GET', '/v1/vault/params')).json).toEqual({ initialized: false });

    const params = { m: 256, t: 1, p: 1, v: 1 as const };
    const v = await createVault('a-long-master-password', params);
    const setup = await call('POST', '/v1/vault/setup', {
      setupSecret: SECRET,
      kdfSalt: toB64u(v.kdfSalt),
      kdfParams: v.kdfParams,
      mkWrappedPdk: toB64u(v.mkWrappedPdk),
      mkWrappedRk: toB64u(v.mkWrappedRk),
      authHash: toB64u(v.authHash),
      recoveryAuthHash: toB64u(v.recoveryAuthHash),
      tgChannelId: '1234',
      tgAccessHash: '5678',
    });
    expect(setup.status).toBe(201);
    expect((await call('POST', '/v1/vault/setup', {})).status).toBeGreaterThanOrEqual(400);

    // A second device unlocks from the public params alone.
    const p = (await call('GET', '/v1/vault/params')).json;
    const pdk = await derivePasswordSecret(
      'a-long-master-password',
      fromB64u(p.kdfSalt),
      p.kdfParams,
    );
    const token = toB64u(await deriveAuthToken(pdk));
    expect((await call('GET', '/v1/vault/keys', undefined, 'bad')).status).toBe(401);
    const keys = (await call('GET', '/v1/vault/keys', undefined, token)).json;
    expect(keys).toMatchObject({ tgChannelId: '1234', tgAccessHash: '5678' });
    const mk = await unwrapMasterKeyWithPassword(pdk, fromB64u(keys.mkWrappedPdk));
    const meta = await deriveMetaKey(mk);

    const folderId = uuidv7();
    const nameEnc = await encryptField(meta, 'Holidays', 'folders', 'name_enc', folderId);
    expect(
      (await call('POST', '/v1/folders', { id: folderId, parentId: null, nameEnc }, token)).status,
    ).toBe(201);

    const fileId = uuidv7();
    const file = {
      id: fileId,
      folderId,
      nameEnc: await encryptField(meta, 'beach.jpg', 'files', 'name_enc', fileId),
      mimeEnc: await encryptField(meta, 'image/jpeg', 'files', 'mime_enc', fileId),
      kind: 'image',
      sizePlain: 10,
      sizeEnc: 58,
      chunkCount: 1,
      fkWrapped: toB64u(randomBytes(60)),
      dedupMac: toB64u(randomBytes(32)),
      tgParts: [{ msgId: 5, fileId: 'FILEID1234567', size: 58, firstChunk: 0, chunkCount: 1 }],
      hasThumb: false,
      sortTime: Date.now(),
    };
    expect((await call('POST', '/v1/files', file, token)).status).toBe(201);
    expect(
      (await call('PATCH', `/v1/files/${fileId}`, { favorite: true }, token)).json.favorite,
    ).toBe(true);

    const sync = (await call('GET', '/v1/sync?since=0', undefined, token)).json;
    expect(sync.folders).toHaveLength(1);
    expect(sync.files).toHaveLength(1);
    expect(await decryptField(meta, sync.files[0].nameEnc, 'files', 'name_enc', fileId)).toBe(
      'beach.jpg',
    );
    expect(sync.files[0].fkWrapped).toBe(file.fkWrapped);

    expect(
      (
        await call(
          'POST',
          '/v1/batch',
          { ops: [{ op: 'patch_file', id: fileId, patch: { trashed: true } }] },
          token,
        )
      ).status,
    ).toBe(200);
    expect((await call('GET', '/v1/trash', undefined, token)).json.files).toHaveLength(1);
    expect((await call('DELETE', `/v1/files/${fileId}`, undefined, token)).status).toBe(200);
    const after = (await call('GET', `/v1/sync?since=${sync.rev}`, undefined, token)).json;
    expect(
      after.files.some((f: { id: string; deleted: boolean }) => f.id === fileId && f.deleted),
    ).toBe(true);
  });
});
