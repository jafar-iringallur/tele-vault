import {
  createVault,
  deriveAuthToken,
  derivePasswordSecret,
  randomBytes,
  toB64u,
  type KdfParams,
} from '@televault/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../env';
import app from '../index';
import { createTestDb } from '../test/d1';

const FAST: KdfParams = { m: 256, t: 1, p: 1, v: 1 };
const TOKEN = '123456789:AAEhBP0av28HHBT_secrettokenvalue_abcdef';
const CHAT = '-1001234567890';
const SECRET = 'setup-secret-1234567890';

let env: Env;
let bearer: string;
let calls: Array<{ url: string; init?: RequestInit }>;
let files: Map<string, Uint8Array>;
let nextMsg: number;
let behaviour: { flood?: number; memberStatus?: string; failDelete?: string };

/** A stand-in for api.telegram.org. */
async function fakeTelegram(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  calls.push({ url, init });
  const json = (o: unknown, status = 200) =>
    new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
  const bodyOf = () => (init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : {});

  const m = /^https:\/\/api\.telegram\.org\/bot([^/]+)\/(\w+)$/.exec(url);
  if (m) {
    if (m[1] !== TOKEN)
      return json({ ok: false, error_code: 401, description: 'Unauthorized' }, 401);
    if (behaviour.flood) {
      return json(
        {
          ok: false,
          error_code: 429,
          description: 'Too Many Requests: retry after 7',
          parameters: { retry_after: behaviour.flood },
        },
        429,
      );
    }
    switch (m[2]) {
      case 'getMe':
        return json({ ok: true, result: { id: 123456789, username: 'my_vault_bot' } });
      case 'getChat':
        return bodyOf().chat_id === CHAT
          ? json({ ok: true, result: { type: 'channel', title: 'Vault' } })
          : json({ ok: false, error_code: 400, description: 'Bad Request: chat not found' }, 400);
      case 'getChatMember':
        return json({
          ok: true,
          result: {
            status: behaviour.memberStatus ?? 'administrator',
            can_post_messages: true,
            can_delete_messages: true,
          },
        });
      case 'sendDocument': {
        const form = init!.body as FormData;
        const doc = form.get('document') as unknown as File;
        const id = `FILEID${String(nextMsg).padStart(6, '0')}abcdefghij`;
        files.set(id, new Uint8Array(await doc.arrayBuffer()));
        expect(doc.name).toMatch(/\.tv$/);
        expect(form.get('chat_id')).toBe(CHAT);
        expect(form.get('caption')).toBeNull();
        return json({
          ok: true,
          result: { message_id: nextMsg++, document: { file_id: id, file_name: doc.name } },
        });
      }
      case 'getFile': {
        const id = bodyOf().file_id as string;
        return files.has(id)
          ? json({ ok: true, result: { file_id: id, file_path: `documents/${id}` } })
          : json({ ok: false, error_code: 400, description: 'Bad Request: wrong file_id' }, 400);
      }
      case 'deleteMessage':
        if (behaviour.failDelete)
          return json({ ok: false, error_code: 400, description: behaviour.failDelete }, 400);
        return json({ ok: true, result: true });
    }
  }
  const f = /^https:\/\/api\.telegram\.org\/file\/bot([^/]+)\/documents\/(.+)$/.exec(url);
  if (f && f[1] === TOKEN && files.has(f[2]!)) {
    const data = files.get(f[2]!)!;
    const range = /bytes=(\d+)-(\d+)/.exec(new Headers(init?.headers).get('Range') ?? '');
    if (range) {
      const part = data.slice(Number(range[1]), Number(range[2]) + 1);
      return new Response(part, {
        status: 206,
        headers: {
          'Content-Range': `bytes ${range[1]}-${range[2]}/${data.length}`,
          'Content-Length': String(part.length),
        },
      });
    }
    return new Response(data, { status: 200, headers: { 'Content-Length': String(data.length) } });
  }
  return new Response('not found', { status: 404 });
}

async function setupVault() {
  const t = createTestDb();
  env = {
    DB: t.d1,
    ALLOWED_ORIGIN: 'http://localhost',
    SETUP_SECRET: SECRET,
    TG_BOT_TOKEN: TOKEN,
    TG_CHAT_ID: CHAT,
  };
  const v = await createVault('a-long-master-password', FAST);
  const pdk = await derivePasswordSecret('a-long-master-password', v.kdfSalt, v.kdfParams);
  bearer = toB64u(await deriveAuthToken(pdk));
  const res = await app.request(
    '/v1/vault/setup',
    {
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
    },
    env,
  );
  expect(res.status).toBe(201);
}

const req = (path: string, init: RequestInit = {}, auth: string | null = bearer) =>
  app.request(
    path,
    {
      ...init,
      headers: { ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...(init.headers ?? {}) },
    },
    env,
  );

const NAME = '018f0000-0000-7000-8000-000000000001.0.tv';

beforeEach(async () => {
  calls = [];
  files = new Map();
  nextMsg = 100;
  behaviour = {};
  vi.stubGlobal('fetch', fakeTelegram);
  await setupVault();
});
afterEach(() => vi.unstubAllGlobals());

describe('/v1/tg/check', () => {
  it('needs the setup secret and reports a healthy bot and channel', async () => {
    expect((await req('/v1/tg/check', {}, null)).status).toBe(403);
    const ok = await req('/v1/tg/check', { headers: { 'X-Setup-Secret': SECRET } }, null);
    expect(await ok.json()).toEqual({
      ok: true,
      bot: 'my_vault_bot',
      channel: 'Vault',
      canPost: true,
      canDelete: true,
      problems: [],
    });
  });

  it('explains what is wrong', async () => {
    behaviour.memberStatus = 'member';
    const r = (await (
      await req('/v1/tg/check', { headers: { 'X-Setup-Secret': SECRET } }, null)
    ).json()) as { ok: boolean; problems: string[] };
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/not an administrator/);
    env.TG_CHAT_ID = '-100999';
    const r2 = (await (
      await req('/v1/tg/check', { headers: { 'X-Setup-Secret': SECRET } }, null)
    ).json()) as { problems: string[] };
    expect(r2.problems.join(' ')).toMatch(/Cannot read the channel/);
  });

  it('says so when the Worker is not configured', async () => {
    env.TG_BOT_TOKEN = '';
    const res = await req('/v1/tg/check', { headers: { 'X-Setup-Secret': SECRET } }, null);
    expect(res.status).toBe(503);
  });
});

describe('upload, file, delete', () => {
  it('requires the bearer token', async () => {
    expect(
      (await req(`/v1/tg/upload?name=${NAME}`, { method: 'POST', body: new Uint8Array(4) }, null))
        .status,
    ).toBe(401);
    expect((await req('/v1/tg/file?fileId=abcdefghijk', {}, null)).status).toBe(401);
    expect((await req('/v1/tg/delete', { method: 'POST', body: '{}' }, null)).status).toBe(401);
  });

  it('uploads ciphertext with an opaque name and gets the same bytes back, with ranges', async () => {
    const data = randomBytes(5000);
    const up = await req(`/v1/tg/upload?name=${NAME}`, { method: 'POST', body: data });
    expect(up.status).toBe(201);
    const { msgId, fileId } = (await up.json()) as { msgId: number; fileId: string };
    expect(msgId).toBe(100);

    const all = await req(`/v1/tg/file?fileId=${fileId}`);
    expect(all.status).toBe(200);
    expect(new Uint8Array(await all.arrayBuffer())).toEqual(data);

    const part = await req(`/v1/tg/file?fileId=${fileId}`, { headers: { Range: 'bytes=100-199' } });
    expect(part.status).toBe(206);
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(data.slice(100, 200));
  });

  it('never exposes the bot token to the client', async () => {
    const up = await req(`/v1/tg/upload?name=${NAME}`, { method: 'POST', body: randomBytes(10) });
    const { fileId } = (await up.json()) as { fileId: string };
    const responses = [
      await req(`/v1/tg/file?fileId=${fileId}`),
      await req('/v1/tg/file?fileId=NOPE_NOPE_NOPE_X'),
    ];
    for (const r of responses) {
      const text = new TextDecoder().decode(await r.clone().arrayBuffer());
      expect(JSON.stringify([...r.headers])).not.toContain('secrettoken');
      expect(text).not.toContain('secrettoken');
    }
  });

  it('rejects bad names, empty and oversized bodies', async () => {
    expect(
      (await req('/v1/tg/upload?name=holiday.jpg', { method: 'POST', body: new Uint8Array(4) }))
        .status,
    ).toBe(400);
    expect(
      (await req(`/v1/tg/upload?name=${NAME}`, { method: 'POST', body: new Uint8Array(0) })).status,
    ).toBe(413);
    expect(
      (
        await req(`/v1/tg/upload?name=${NAME}`, {
          method: 'POST',
          body: new Uint8Array(20_000_001),
        })
      ).status,
    ).toBe(413);
    expect(calls.filter((c) => c.url.includes('sendDocument'))).toHaveLength(0);
  });

  it('turns Telegram flood waits into 429 with retryAfter', async () => {
    behaviour.flood = 11;
    const res = await req(`/v1/tg/upload?name=${NAME}`, {
      method: 'POST',
      body: new Uint8Array(4),
    });
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: { code: 'flood_wait', retryAfter: 11 } });
  });

  it('a wrong file id is an error, not a crash', async () => {
    const res = await req('/v1/tg/file?fileId=doesnotexist123');
    expect(res.status).toBe(502);
    expect((await req('/v1/tg/file?fileId=bad id!')).status).toBe(400);
  });

  it('deletes messages, treats already-deleted ones as success, and surfaces other errors', async () => {
    const del = (ids: number[]) =>
      req('/v1/tg/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ msgIds: ids }),
      });
    expect((await del([100, 101])).status).toBe(200);
    expect(calls.filter((c) => c.url.endsWith('/deleteMessage'))).toHaveLength(2);
    behaviour.failDelete = 'Bad Request: message to delete not found';
    expect((await del([100])).status).toBe(200);
    behaviour.failDelete = 'Bad Request: not enough rights to delete a message';
    expect((await del([100])).status).toBe(502);
    expect((await del([])).status).toBe(400);
    expect((await del(Array.from({ length: 41 }, (_, i) => i + 1))).status).toBe(400);
  });
});

describe('setup secret hardening', () => {
  const check = (secret: string) =>
    req('/v1/tg/check', { headers: { 'X-Setup-Secret': secret } }, null);

  it('refuses to run with a missing or short SETUP_SECRET', async () => {
    env.SETUP_SECRET = 'short';
    expect((await check('short')).status).toBe(503);
    env.SETUP_SECRET = '';
    expect((await check('')).status).toBe(503);
  });

  it('blocks an IP after repeated wrong guesses, even if the right one follows', async () => {
    for (let i = 0; i < 5; i++) expect((await check(`wrong-guess-${i}-padding`)).status).toBe(403);
    expect((await check('wrong-guess-again-padding')).status).toBe(429);
    expect((await check(SECRET)).status).toBe(429);
  });
});
