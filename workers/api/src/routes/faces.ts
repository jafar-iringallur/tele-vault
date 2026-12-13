import { facesPutSchema, facesQuerySchema, fromB64u, toB64u } from '@televault/shared';
import { Hono } from 'hono';
import { BUMP_REV, REV_SQL, blobBytes, jsonBody, parse, toBlob } from '../db';
import type { AppEnv } from '../env';
import { ApiError } from '../errors';

export const faces = new Hono<AppEnv>();

interface FaceRow {
  id: string;
  kind: 'index' | 'person';
  data_enc: unknown;
  deleted: number;
  rev: number;
}

/** Sealed face rows changed since `since`, paged by rev. */
faces.get('/faces', async (c) => {
  const q = parse(facesQuerySchema, Object.fromEntries(new URL(c.req.url).searchParams));
  const [res, head] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT * FROM face_rows WHERE rev > ? ORDER BY rev LIMIT ?').bind(
      q.since,
      q.limit + 1,
    ),
    c.env.DB.prepare('SELECT rev_counter FROM vault WHERE id = 1'),
  ]);
  let rows = res!.results as unknown as FaceRow[];
  const hasMore = rows.length > q.limit;
  if (hasMore) {
    rows = rows.slice(0, q.limit);
    // A batch shares one rev across rows: never split a rev between pages.
    const lastRev = rows[rows.length - 1]!.rev;
    const trimmed = rows.filter((r) => r.rev < lastRev);
    if (trimmed.length > 0) rows = trimmed;
  }
  return c.json({
    rows: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      dataEnc: toB64u(blobBytes(r.data_enc)),
      deleted: r.deleted === 1,
      rev: r.rev,
    })),
    nextSince: rows.length > 0 ? rows[rows.length - 1]!.rev : q.since,
    hasMore,
    rev: (head!.results[0] as { rev_counter: number } | undefined)?.rev_counter ?? 0,
  });
});

/** Upsert sealed rows (last write wins). All rows of one call share a rev. */
faces.put('/faces', async (c) => {
  const b = parse(facesPutSchema, await jsonBody(c.req.raw));
  const db = c.env.DB;
  const now = Date.now();
  const stmts = [db.prepare(BUMP_REV)];
  for (const r of b.rows) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO face_rows (id, kind, data_enc, deleted, updated_at, rev)
           VALUES (?, ?, ?, ?, ?, ${REV_SQL})
           ON CONFLICT (id) DO UPDATE SET data_enc = excluded.data_enc, deleted = excluded.deleted,
             updated_at = excluded.updated_at, rev = excluded.rev
           WHERE face_rows.kind = excluded.kind`,
        )
        .bind(r.id, r.kind, toBlob(fromB64u(r.dataEnc)), r.deleted ? 1 : 0, now),
    );
  }
  await db.batch(stmts);
  return c.json({ ok: true });
});

/** Forget everything face-related (turning the feature off and clearing the server copy). */
faces.delete('/faces', async (c) => {
  await c.env.DB.batch([c.env.DB.prepare(BUMP_REV), c.env.DB.prepare('DELETE FROM face_rows')]);
  return c.json({ ok: true });
});

const MODEL_NAME = /^[A-Za-z0-9_.-]+\.onnx$/;
const DEFAULT_MODEL_BASE =
  'https://github.com/jafar-iringallur/tele-vault/releases/download/face-models-v1/';

/**
 * The detection and embedding models, relayed from their public host so the app can load them from
 * its own origin (the hosts send no CORS headers, and static assets are capped at 25 MB). The
 * models are public files: nothing about the user goes upstream. Cached at the edge.
 */
faces.get('/faces/model/:name', async (c) => {
  const name = c.req.param('name');
  if (!MODEL_NAME.test(name)) throw new ApiError(404, 'not_found', 'Unknown model.');
  const base = c.env.FACE_MODEL_BASE ?? DEFAULT_MODEL_BASE;
  const res = await fetch(base + name, {
    cf: { cacheEverything: true, cacheTtl: 31536000 },
  } as RequestInit);
  if (!res.ok || !res.body) throw new ApiError(502, 'model_unavailable', 'Model download failed.');
  return new Response(res.body, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'private, max-age=31536000, immutable',
      ...(res.headers.get('Content-Length')
        ? { 'Content-Length': res.headers.get('Content-Length')! }
        : {}),
    },
  });
});
