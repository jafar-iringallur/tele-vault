import {
  createVault,
  deriveAuthToken,
  deriveMetaKey,
  derivePasswordSecret,
  encryptField,
  randomBytes,
  toB64u,
  changePassword,
  type KdfParams,
} from '@televault/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Env } from './env';
import app from './index';
import { createTestDb, type TestDb } from './test/d1';

const FAST: KdfParams = { m: 256, t: 1, p: 1, v: 1 };
const SECRET = 'setup-secret-1234567890';
const PASSWORD = 'a-long-master-password';

let t: TestDb;
let env: Env;
let token: string;
let recoveryToken: string;
let meta: CryptoKey;

const b64 = (b: Uint8Array) => toB64u(b);

async function call(method: string, path: string, body?: unknown, bearer: string | null = token) {
  const res = await app.request(
    path,
    {
      method,
      headers: {
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        'CF-Connecting-IP': '9.9.9.9',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    },
    env,
  );
  const text = await res.text();
  return { status: res.status, json: text ? (JSON.parse(text) as any) : null }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

async function setupVault() {
  const v = await createVault(PASSWORD, FAST);
  meta = await deriveMetaKey(v.mk);
  const pdk = await derivePasswordSecret(PASSWORD, v.kdfSalt, v.kdfParams);
  token = b64(await deriveAuthToken(pdk));
  const { importSecret } = await import('@televault/shared');
  recoveryToken = b64(await deriveAuthToken(await importSecret(v.recoveryKey)));
  const body = {
    setupSecret: SECRET,
    kdfSalt: b64(v.kdfSalt),
    kdfParams: v.kdfParams,
    mkWrappedPdk: b64(v.mkWrappedPdk),
    mkWrappedRk: b64(v.mkWrappedRk),
    authHash: b64(v.authHash),
    recoveryAuthHash: b64(v.recoveryAuthHash),
  };
  return { v, body, pdk };
}

const fileBody = (over: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(),
  folderId: null,
  nameEnc: 'bmFtZQ',
  mimeEnc: 'bWltZQ',
  kind: 'image',
  sizePlain: 100,
  sizeEnc: 148,
  chunkCount: 1,
  fkWrapped: b64(randomBytes(60)),
  dedupMac: b64(randomBytes(32)),
  tgParts: [{ msgId: 7, fileId: 'FILEID1234567', size: 148, firstChunk: 0, chunkCount: 1 }],
  hasThumb: false,
  sortTime: 1_700_000_000_000,
  ...over,
});

beforeEach(() => {
  t = createTestDb();
  env = {
    DB: t.d1,
    ALLOWED_ORIGIN: 'http://localhost',
    SETUP_SECRET: SECRET,
    TG_BOT_TOKEN: '',
    TG_CHAT_ID: '',
  };
});

describe('vault', () => {
  it('setup: wrong secret refused, success once, second refused', async () => {
    const { body } = await setupVault();
    expect(
      (await call('POST', '/v1/vault/setup', { ...body, setupSecret: 'x'.repeat(20) }, null))
        .status,
    ).toBe(403);
    expect((await call('POST', '/v1/vault/setup', body, null)).status).toBe(201);
    expect((await call('POST', '/v1/vault/setup', body, null)).status).toBe(409);
  });

  it('params are public; keys need auth', async () => {
    expect((await call('GET', '/v1/vault/params', undefined, null)).json).toEqual({
      initialized: false,
    });
    const { body } = await setupVault();
    await call('POST', '/v1/vault/setup', body, null);
    const p = await call('GET', '/v1/vault/params', undefined, null);
    expect(p.json).toMatchObject({ initialized: true, kdfSalt: body.kdfSalt, kdfParams: FAST });
    expect((await call('GET', '/v1/vault/keys', undefined, null)).status).toBe(401);
    const k = await call('GET', '/v1/vault/keys');
    expect(k.status).toBe(200);
    expect(k.json.mkWrappedPdk).toBe(body.mkWrappedPdk);
  });

  it('rejects unknown fields without echoing values', async () => {
    const { body } = await setupVault();
    const r = await call('POST', '/v1/vault/setup', { ...body, sneaky: 'LEAKME' }, null);
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.json)).not.toContain('LEAKME');
  });

  it('saves channel info, changes password, and old token stops working', async () => {
    const { body, v, pdk } = await setupVault();
    await call('POST', '/v1/vault/setup', body, null);
    expect(
      (await call('PUT', '/v1/vault/channel', { tgChannelId: '123', tgAccessHash: '456' })).status,
    ).toBe(200);
    expect((await call('GET', '/v1/vault/keys')).json).toMatchObject({
      tgChannelId: '123',
      tgAccessHash: '456',
    });

    const next = await changePassword(pdk, v.mkWrappedPdk, 'second-long-password', FAST);
    const pwBody = {
      kdfSalt: b64(next.kdfSalt),
      kdfParams: next.kdfParams,
      mkWrappedPdk: b64(next.mkWrappedPdk),
      authHash: b64(next.authHash),
    };
    expect((await call('PUT', '/v1/vault/password', pwBody)).status).toBe(200);
    expect((await call('GET', '/v1/vault/keys')).status).toBe(401);
    const newPdk = await derivePasswordSecret('second-long-password', next.kdfSalt, next.kdfParams);
    const newToken = b64(await deriveAuthToken(newPdk));
    expect((await call('GET', '/v1/vault/keys', undefined, newToken)).status).toBe(200);
  });

  it('recovery token only works on /vault/recover, and can set a new password', async () => {
    const { body, v, pdk } = await setupVault();
    await call('POST', '/v1/vault/setup', body, null);
    expect((await call('GET', '/v1/vault/recover', undefined, token)).status).toBe(401);
    expect((await call('GET', '/v1/folders/root/children', undefined, recoveryToken)).status).toBe(
      401,
    );
    const r = await call('GET', '/v1/vault/recover', undefined, recoveryToken);
    expect(r.status).toBe(200);
    expect(r.json.mkWrappedRk).toBe(body.mkWrappedRk);
    const next = await changePassword(pdk, v.mkWrappedPdk, 'recovered-password-1', FAST);
    const set = await call(
      'POST',
      '/v1/vault/recover',
      {
        kdfSalt: b64(next.kdfSalt),
        kdfParams: next.kdfParams,
        mkWrappedPdk: b64(next.mkWrappedPdk),
        authHash: b64(next.authHash),
      },
      recoveryToken,
    );
    expect(set.status).toBe(200);
  });
});

describe('folders and files', () => {
  beforeEach(async () => {
    const { body } = await setupVault();
    await call('POST', '/v1/vault/setup', body, null);
  });

  it('creates folders idempotently, lists children, renames, moves, trashes and restores', async () => {
    const a = crypto.randomUUID();
    const b = crypto.randomUUID();
    const nameA = await encryptField(meta, 'A', 'folders', 'name_enc', a);
    const created = await call('POST', '/v1/folders', { id: a, parentId: null, nameEnc: nameA });
    expect(created.status).toBe(201);
    expect(
      (await call('POST', '/v1/folders', { id: a, parentId: null, nameEnc: nameA })).status,
    ).toBe(201);
    await call('POST', '/v1/folders', {
      id: b,
      parentId: a,
      nameEnc: await encryptField(meta, 'B', 'folders', 'name_enc', b),
    });

    let root = await call('GET', '/v1/folders/root/children');
    expect(root.json.folders.map((f: any) => f.id)).toEqual([a]); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect((await call('GET', `/v1/folders/${a}/children`)).json.folders).toHaveLength(1);

    const moved = await call('PATCH', `/v1/folders/${b}`, { parentId: null });
    expect(moved.json.parentId).toBeNull();
    expect((await call('PATCH', `/v1/folders/${a}`, { parentId: a })).status).toBe(400);

    await call('PATCH', `/v1/folders/${a}`, { trashed: true });
    root = await call('GET', '/v1/folders/root/children');
    expect(root.json.folders.map((f: any) => f.id)).toEqual([b]); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect((await call('GET', '/v1/trash')).json.folders).toHaveLength(1);
    await call('PATCH', `/v1/folders/${a}`, { trashed: false });
    expect((await call('GET', '/v1/trash')).json.folders).toHaveLength(0);
    expect(
      (await call('PATCH', `/v1/folders/${crypto.randomUUID()}`, { trashed: true })).status,
    ).toBe(404);
  });

  it('creates files, refuses duplicate content, patches, trashes and tombstones', async () => {
    const f = fileBody();
    const made = await call('POST', '/v1/files', f);
    expect(made.status).toBe(201);
    expect(made.json).toMatchObject({
      id: f.id,
      kind: 'image',
      favorite: false,
      tgParts: f.tgParts,
    });
    expect((await call('POST', '/v1/files', f)).status).toBe(201); // retry is idempotent
    expect((await call('POST', '/v1/files', fileBody({ dedupMac: f.dedupMac }))).status).toBe(409);

    expect((await call('PATCH', `/v1/files/${f.id}`, { favorite: true })).json.favorite).toBe(true);
    await call('PATCH', `/v1/files/${f.id}`, { trashed: true });
    expect((await call('GET', '/v1/folders/root/children')).json.files).toHaveLength(0);
    expect((await call('GET', '/v1/trash')).json.files).toHaveLength(1);

    expect((await call('DELETE', `/v1/files/${f.id}`)).status).toBe(200);
    expect((await call('GET', '/v1/trash')).json.files).toHaveLength(0);
    // The tombstone syncs, and frees the dedup slot.
    const sync = await call('GET', '/v1/sync?since=0');
    expect(sync.json.files[0]).toMatchObject({ id: f.id, deleted: true });
    expect((await call('POST', '/v1/files', fileBody({ dedupMac: f.dedupMac }))).status).toBe(201);
  });

  it('stores thumbnails with the file, back-fills them, returns them in batches and deletes them', async () => {
    const a = fileBody({ thumbEnc: b64(randomBytes(500)) });
    const b = fileBody({ dedupMac: b64(randomBytes(32)) });
    expect((await call('POST', '/v1/files', a)).status).toBe(201);
    expect((await call('POST', '/v1/files', b)).status).toBe(201);
    let got = await call('POST', '/v1/thumbs/get', { ids: [a.id, b.id as string] });
    expect(got.status).toBe(200);
    expect(Object.keys(got.json.thumbs)).toEqual([a.id]);
    expect(
      (await call('PUT', `/v1/files/${b.id}/thumb`, { thumbEnc: b64(randomBytes(300)) })).status,
    ).toBe(200);
    got = await call('POST', '/v1/thumbs/get', { ids: [a.id, b.id as string] });
    expect(Object.keys(got.json.thumbs).sort()).toEqual([a.id, b.id as string].sort());
    expect(
      (await call('PUT', `/v1/files/${crypto.randomUUID()}/thumb`, { thumbEnc: 'AAAA' })).status,
    ).toBe(404);
    expect((await call('POST', '/v1/thumbs/get', { ids: [] })).status).toBe(400);
    expect(
      (await call('PUT', `/v1/files/${a.id}/thumb`, { thumbEnc: 'x'.repeat(200_000) })).status,
    ).toBe(400);
    expect((await call('DELETE', `/v1/files/${a.id}`)).status).toBe(200);
    got = await call('POST', '/v1/thumbs/get', { ids: [a.id] });
    expect(got.json.thumbs).toEqual({});
  });

  it('validates bodies strictly', async () => {
    expect((await call('POST', '/v1/files', fileBody({ kind: 'weird' }))).status).toBe(400);
    expect((await call('POST', '/v1/files', fileBody({ extra: 1 }))).status).toBe(400);
    expect(
      (await call('POST', '/v1/folders', { id: 'nope', parentId: null, nameEnc: 'x' })).status,
    ).toBe(400);
    expect((await call('PATCH', `/v1/files/${crypto.randomUUID()}`, {})).status).toBe(404);
  });

  it('batch applies many operations under one rev', async () => {
    const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    for (const id of ids)
      await call('POST', '/v1/files', fileBody({ id, dedupMac: b64(randomBytes(32)) }));
    const folder = crypto.randomUUID();
    await call('POST', '/v1/folders', { id: folder, parentId: null, nameEnc: 'ZGly' });
    const before = (await call('GET', '/v1/sync?since=0')).json.rev;
    const r = await call('POST', '/v1/batch', {
      ops: ids.map((id) => ({ op: 'patch_file', id, patch: { folderId: folder } })),
    });
    expect(r.json).toEqual({ ok: true, count: 3 });
    const sync = await call('GET', `/v1/sync?since=${before}`);
    expect(sync.json.files).toHaveLength(3);
    expect(new Set(sync.json.files.map((x: any) => x.rev)).size).toBe(1); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(sync.json.files.every((x: any) => x.folderId === folder)).toBe(true); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect((await call('POST', '/v1/batch', { ops: [] })).status).toBe(400);
  });

  it('a failing batch changes nothing (atomic)', async () => {
    const id = crypto.randomUUID();
    await call('POST', '/v1/files', fileBody({ id }));
    const fid = crypto.randomUUID();
    await call('POST', '/v1/folders', { id: fid, parentId: null, nameEnc: 'ZGly' });
    const before = (await call('GET', '/v1/sync?since=0')).json;
    const r = await call('POST', '/v1/batch', {
      ops: [
        { op: 'patch_file', id, patch: { favorite: true } },
        { op: 'patch_folder', id: fid, patch: { parentId: crypto.randomUUID() } },
      ],
    });
    expect(r.status).toBe(500); // FK violation on the unknown parent rolls the whole batch back
    const after = (await call('GET', '/v1/sync?since=0')).json;
    expect(after.rev).toBe(before.rev);
    expect(after.files.find((x: any) => x.id === id).favorite).toBe(false); // eslint-disable-line @typescript-eslint/no-explicit-any
  });

  it('sync pages through every change exactly once, in rev order', async () => {
    const folders: string[] = [];
    for (let i = 0; i < 7; i++) {
      const id = crypto.randomUUID();
      folders.push(id);
      await call('POST', '/v1/folders', { id, parentId: null, nameEnc: 'ZGly' });
    }
    for (let i = 0; i < 6; i++)
      await call('POST', '/v1/files', fileBody({ dedupMac: b64(randomBytes(32)) }));
    const seen: number[] = [];
    let since = 0;
    for (let guard = 0; guard < 20; guard++) {
      const r = await call('GET', `/v1/sync?since=${since}&limit=4`);
      for (const x of [...r.json.folders, ...r.json.files]) seen.push(x.rev);
      since = r.json.nextSince;
      if (!r.json.hasMore) break;
    }
    expect(seen).toHaveLength(13);
    expect(new Set(seen).size).toBe(13);
    expect((await call('GET', `/v1/sync?since=${since}`)).json.folders).toHaveLength(0);
  });

  it('never stores plaintext names or keys', async () => {
    const id = crypto.randomUUID();
    const enc = await encryptField(meta, 'Secret Plans.pdf', 'files', 'name_enc', id);
    await call('POST', '/v1/files', fileBody({ id, nameEnc: enc }));
    const f = crypto.randomUUID();
    await call('POST', '/v1/folders', {
      id: f,
      parentId: null,
      nameEnc: await encryptField(meta, 'Taxes 2026', 'folders', 'name_enc', f),
    });
    const dump = JSON.stringify([
      (await call('GET', '/v1/export')).json,
      t.raw.prepare('SELECT * FROM files').all(),
      t.raw.prepare('SELECT * FROM folders').all(),
    ]);
    expect(dump).not.toContain('Secret Plans');
    expect(dump).not.toContain('Taxes');
    expect(dump).not.toContain(PASSWORD);
  });

  it('usage and export respond', async () => {
    await call('POST', '/v1/files', fileBody());
    expect((await call('GET', '/v1/usage')).json).toMatchObject({ files: 1, folders: 0 });
    expect((await call('GET', '/v1/export')).json.files).toHaveLength(1);
  });
});
