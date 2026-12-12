import {
  fromB64u,
  shareCreateSchema,
  shareContentSchema,
  sharePatchSchema,
  sha256,
  timingSafeEqual,
  toB64u,
} from '@televault/shared';
import { Hono } from 'hono';
import { isBlocked, recordFailure } from '../auth';
import { blobBytes, jsonBody, parse, toBlob } from '../db';
import type { AppEnv, Env } from '../env';
import { ApiError } from '../errors';
import { proxyTgFile } from './tg';

interface ShareRow {
  id: string;
  kind: 'file' | 'folder' | 'selection';
  target_id: string | null;
  file_ids: string;
  payload_enc: unknown;
  key_enc: unknown;
  pw_salt: unknown;
  pw_params: string | null;
  pw_proof_hash: unknown;
  live: number;
  sk_wrapped: unknown;
  created_at: number;
  expires_at: number | null;
}

const now = () => Math.floor(Date.now() / 1000);
const IN_CHUNK = 80; // D1 allows 100 bound variables per statement

const shareJson = (r: ShareRow) => ({
  id: r.id,
  kind: r.kind,
  targetId: r.target_id,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  hasPassword: r.pw_proof_hash != null,
  live: r.live === 1,
  fileIds: JSON.parse(r.file_ids) as string[],
  keyEnc: toB64u(blobBytes(r.key_enc)),
});

async function countExisting(env: Env, table: 'files' | 'folders', ids: string[]) {
  let n = 0;
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const part = ids.slice(i, i + IN_CHUNK);
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM ${table} WHERE deleted = 0 AND id IN (${part.map(() => '?').join(',')})`,
    )
      .bind(...part)
      .first<{ n: number }>();
    n += row?.n ?? 0;
  }
  return n;
}

// ---- owner routes (behind requireAuth) ----------------------------------------------------------

export const shares = new Hono<AppEnv>();

shares.post('/', async (c) => {
  const b = parse(shareCreateSchema, await jsonBody(c.req.raw));
  if (b.expiresAt !== null && b.expiresAt <= now())
    throw new ApiError(400, 'invalid_request', 'The expiry date is in the past.');
  if (b.kind === 'selection') {
    if (b.targetId !== null || b.live)
      throw new ApiError(
        400,
        'invalid_request',
        'A selection has no single target and cannot be live.',
      );
  } else {
    if (b.targetId === null) throw new ApiError(400, 'invalid_request', 'Nothing to share.');
    const table = b.kind === 'file' ? 'files' : 'folders';
    if ((await countExisting(c.env, table, [b.targetId])) !== 1)
      throw new ApiError(404, 'not_found', 'Nothing to share.');
  }
  const fileIds = [...new Set(b.fileIds)];
  if ((await countExisting(c.env, 'files', fileIds)) !== fileIds.length)
    throw new ApiError(400, 'invalid_request', 'Some files no longer exist.');
  if (b.live && b.kind !== 'folder')
    throw new ApiError(400, 'invalid_request', 'Only folder links can follow the folder.');
  if (b.kind === 'file' && (fileIds.length !== 1 || fileIds[0] !== b.targetId))
    throw new ApiError(400, 'invalid_request', 'A file link covers exactly that file.');

  const pw = b.password;
  await c.env.DB.prepare(
    `INSERT INTO shares (id, kind, target_id, file_ids, payload_enc, key_enc, pw_salt, pw_params,
                         pw_proof_hash, sk_wrapped, created_at, expires_at, live)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      b.id,
      b.kind,
      b.targetId,
      JSON.stringify(fileIds),
      toBlob(fromB64u(b.payloadEnc)),
      toBlob(fromB64u(b.keyEnc)),
      pw ? toBlob(fromB64u(pw.salt)) : null,
      pw ? JSON.stringify(pw.params) : null,
      pw ? toBlob(fromB64u(pw.proofHash)) : null,
      pw ? toBlob(fromB64u(pw.skWrapped)) : null,
      now(),
      b.expiresAt,
      b.live ? 1 : 0,
    )
    .run();
  const row = await c.env.DB.prepare('SELECT * FROM shares WHERE id = ?')
    .bind(b.id)
    .first<ShareRow>();
  return c.json(shareJson(row!), 201);
});

shares.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT * FROM shares ORDER BY created_at DESC',
  ).all<ShareRow>();
  return c.json({ shares: results.map(shareJson) });
});

/** Live folder links: the owner's app sends the new file list when the folder changes. */
shares.put('/:id/content', async (c) => {
  const b = parse(shareContentSchema, await jsonBody(c.req.raw));
  const row = await c.env.DB.prepare('SELECT * FROM shares WHERE id = ?')
    .bind(c.req.param('id'))
    .first<ShareRow>();
  if (!row) throw new ApiError(404, 'not_found', 'Link not found.');
  if (row.live !== 1)
    throw new ApiError(400, 'invalid_request', 'This link does not follow its folder.');
  const fileIds = [...new Set(b.fileIds)];
  if ((await countExisting(c.env, 'files', fileIds)) !== fileIds.length)
    throw new ApiError(400, 'invalid_request', 'Some files no longer exist.');
  await c.env.DB.prepare('UPDATE shares SET payload_enc = ?, file_ids = ? WHERE id = ?')
    .bind(toBlob(fromB64u(b.payloadEnc)), JSON.stringify(fileIds), row.id)
    .run();
  return c.json({ ok: true });
});

shares.patch('/:id', async (c) => {
  const b = parse(sharePatchSchema, await jsonBody(c.req.raw));
  if (b.expiresAt !== null && b.expiresAt <= now())
    throw new ApiError(400, 'invalid_request', 'The expiry date is in the past.');
  await c.env.DB.prepare('UPDATE shares SET expires_at = ? WHERE id = ?')
    .bind(b.expiresAt, c.req.param('id'))
    .run();
  const row = await c.env.DB.prepare('SELECT * FROM shares WHERE id = ?')
    .bind(c.req.param('id'))
    .first<ShareRow>();
  if (!row) throw new ApiError(404, 'not_found', 'Link not found.');
  return c.json(shareJson(row));
});

shares.delete('/:id', async (c) => {
  await c.env.DB.prepare('DELETE FROM shares WHERE id = ?').bind(c.req.param('id')).run();
  return c.json({ ok: true });
});

// ---- public routes (no login; the link is the credential) ----------------------------------------

export const publicShares = new Hono<AppEnv>();

/** Load a share and enforce expiry and password. Wrong passwords are rate limited per link and IP. */
async function authorise(
  c: { env: Env; req: { header(n: string): string | undefined } },
  id: string,
) {
  if (!/^[A-Za-z0-9_-]{22}$/.test(id))
    throw new ApiError(404, 'not_found', 'This link does not exist or was removed.');
  const row = await c.env.DB.prepare('SELECT * FROM shares WHERE id = ?')
    .bind(id)
    .first<ShareRow>();
  if (!row) throw new ApiError(404, 'not_found', 'This link does not exist or was removed.');
  if (row.expires_at !== null && row.expires_at <= now())
    throw new ApiError(410, 'expired', 'This link has expired.');
  if (row.pw_proof_hash == null) return { row, unlocked: true };

  const header = c.req.header('X-Share-Proof');
  if (!header) return { row, unlocked: false };
  const key = `share:${id}:${c.req.header('CF-Connecting-IP') ?? 'unknown'}`;
  if (await isBlocked(c.env.DB, key, now()))
    throw new ApiError(429, 'rate_limited', 'Too many wrong passwords. Try again later.');
  let ok = false;
  try {
    ok = timingSafeEqual(await sha256(fromB64u(header)), blobBytes(row.pw_proof_hash));
  } catch {
    ok = false;
  }
  if (!ok) {
    await recordFailure(c.env.DB, key, now());
    throw new ApiError(401, 'wrong_password', 'Wrong password.');
  }
  return { row, unlocked: true };
}

interface AvailableFile {
  id: string;
  chunk_count: number;
  size_plain: number;
  tg_parts: string;
}

async function availableFiles(env: Env, ids: string[]): Promise<AvailableFile[]> {
  const out: AvailableFile[] = [];
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const part = ids.slice(i, i + IN_CHUNK);
    const { results } = await env.DB.prepare(
      `SELECT id, chunk_count, size_plain, tg_parts FROM files
       WHERE deleted = 0 AND trashed_at IS NULL AND id IN (${part.map(() => '?').join(',')})`,
    )
      .bind(...part)
      .all<AvailableFile>();
    out.push(...results);
  }
  return out;
}

publicShares.get('/share/:id', async (c) => {
  const { row, unlocked } = await authorise(c, c.req.param('id'));
  if (!unlocked) {
    return c.json({
      locked: true,
      expiresAt: row.expires_at,
      salt: toB64u(blobBytes(row.pw_salt)),
      params: JSON.parse(row.pw_params ?? 'null') as unknown,
    });
  }
  const files = await availableFiles(c.env, JSON.parse(row.file_ids) as string[]);
  if (files.length === 0)
    throw new ApiError(404, 'gone', 'The shared item is no longer available.');
  return c.json({
    locked: false,
    kind: row.kind,
    expiresAt: row.expires_at,
    payloadEnc: toB64u(blobBytes(row.payload_enc)),
    skWrapped: row.sk_wrapped == null ? null : toB64u(blobBytes(row.sk_wrapped)),
    // Part layout only. Telegram file ids stay on the server.
    files: files.map((f) => ({
      id: f.id,
      chunkCount: f.chunk_count,
      sizePlain: f.size_plain,
      parts: (
        JSON.parse(f.tg_parts) as Array<{
          msgId: number;
          size: number;
          firstChunk: number;
          chunkCount: number;
        }>
      ).map((p) => ({
        msgId: p.msgId,
        size: p.size,
        firstChunk: p.firstChunk,
        chunkCount: p.chunkCount,
      })),
    })),
  });
});

publicShares.get('/share/:id/part', async (c) => {
  const { row, unlocked } = await authorise(c, c.req.param('id'));
  if (!unlocked) throw new ApiError(401, 'wrong_password', 'A password is required.');
  const file = c.req.query('file') ?? '';
  const msgId = Number(c.req.query('msg'));
  if (!(JSON.parse(row.file_ids) as string[]).includes(file) || !Number.isInteger(msgId))
    throw new ApiError(404, 'not_found', 'Not part of this link.');
  const [f] = await availableFiles(c.env, [file]);
  if (!f) throw new ApiError(404, 'gone', 'The shared item is no longer available.');
  const part = (JSON.parse(f.tg_parts) as Array<{ msgId: number; fileId: string }>).find(
    (p) => p.msgId === msgId,
  );
  if (!part) throw new ApiError(404, 'not_found', 'Not part of this link.');
  return proxyTgFile(c.env, part.fileId, c.req.header('Range'));
});
