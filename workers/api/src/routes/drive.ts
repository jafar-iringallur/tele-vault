import {
  SYNC_PAGE_SIZE,
  batchSchema,
  fileCreateSchema,
  filePatchSchema,
  folderCreateSchema,
  folderPatchSchema,
  fromB64u,
  syncQuerySchema,
  thumbPutSchema,
  thumbsGetSchema,
  toB64u,
  type BatchBody,
} from '@televault/shared';
import { Hono } from 'hono';
import type { z } from 'zod';
import {
  BUMP_REV,
  REV_SQL,
  blobBytes,
  fileJson,
  folderJson,
  jsonBody,
  parse,
  toBlob,
  type FileRow,
  type FolderRow,
} from '../db';
import type { AppEnv } from '../env';
import { ApiError } from '../errors';

export const drive = new Hono<AppEnv>();

type FilePatch = z.infer<typeof filePatchSchema>;
type FolderPatch = z.infer<typeof folderPatchSchema>;

const isUnique = (e: unknown) => /UNIQUE|constraint/i.test(String((e as Error)?.message ?? e));

// ---- statements (each write = BUMP_REV + the write, in one db.batch) ------------------------

function folderPatchStmt(db: D1Database, id: string, p: FolderPatch, now: number) {
  if (p.parentId === id)
    throw new ApiError(400, 'invalid_request', 'A folder cannot contain itself.');
  const sets: string[] = [];
  const args: unknown[] = [];
  if (p.nameEnc !== undefined) {
    sets.push('name_enc = ?');
    args.push(p.nameEnc);
  }
  if (p.parentId !== undefined) {
    sets.push('parent_id = ?');
    args.push(p.parentId);
  }
  if (p.trashed !== undefined) {
    sets.push('trashed_at = ?');
    args.push(p.trashed ? now : null);
  }
  if (sets.length === 0) throw new ApiError(400, 'invalid_request', 'Nothing to change.');
  return db
    .prepare(
      `UPDATE folders SET ${sets.join(', ')}, updated_at = ?, rev = ${REV_SQL} WHERE id = ? AND deleted = 0`,
    )
    .bind(...args, now, id);
}

function filePatchStmt(db: D1Database, id: string, p: FilePatch, now: number) {
  const sets: string[] = [];
  const args: unknown[] = [];
  if (p.nameEnc !== undefined) {
    sets.push('name_enc = ?');
    args.push(p.nameEnc);
  }
  if (p.folderId !== undefined) {
    sets.push('folder_id = ?');
    args.push(p.folderId);
  }
  if (p.favorite !== undefined) {
    sets.push('favorite = ?');
    args.push(p.favorite ? 1 : 0);
  }
  if (p.trashed !== undefined) {
    sets.push('trashed_at = ?');
    args.push(p.trashed ? now : null);
  }
  if (sets.length === 0) throw new ApiError(400, 'invalid_request', 'Nothing to change.');
  return db
    .prepare(
      `UPDATE files SET ${sets.join(', ')}, updated_at = ?, rev = ${REV_SQL} WHERE id = ? AND deleted = 0`,
    )
    .bind(...args, now, id);
}

const getFolder = (db: D1Database, id: string) =>
  db.prepare('SELECT * FROM folders WHERE id = ?').bind(id).first<FolderRow>();
const getFile = (db: D1Database, id: string) =>
  db.prepare('SELECT * FROM files WHERE id = ?').bind(id).first<FileRow>();

// ---- sync -----------------------------------------------------------------------------------

/** Changed folders/files (including tombstones) since `rev`, paged by rev. */
drive.get('/sync', async (c) => {
  const q = parse(syncQuerySchema, Object.fromEntries(new URL(c.req.url).searchParams));
  const db = c.env.DB;
  // Fetch limit+1 of each so we can tell whether more remain.
  const [folders, files, v] = await db.batch([
    db
      .prepare('SELECT * FROM folders WHERE rev > ? ORDER BY rev LIMIT ?')
      .bind(q.since, q.limit + 1),
    db.prepare('SELECT * FROM files WHERE rev > ? ORDER BY rev LIMIT ?').bind(q.since, q.limit + 1),
    db.prepare('SELECT rev_counter FROM vault WHERE id = 1'),
  ]);
  type Tagged = { kind: 'folder'; row: FolderRow } | { kind: 'file'; row: FileRow };
  const merged: Tagged[] = [
    ...(folders!.results as FolderRow[]).map((row) => ({ kind: 'folder' as const, row })),
    ...(files!.results as FileRow[]).map((row) => ({ kind: 'file' as const, row })),
  ].sort((a, b) => a.row.rev - b.row.rev);

  // Each query returned its smallest limit+1 revs, so the first limit+1 of the union are complete.
  const hasMore = merged.length > q.limit;
  let page = merged.slice(0, q.limit);
  if (hasMore) {
    // A batch shares one rev across rows: never split a rev between pages.
    const lastRev = page[page.length - 1]!.row.rev;
    const trimmed = page.filter((t) => t.row.rev < lastRev);
    if (trimmed.length > 0) page = trimmed;
  }
  const nextSince = page.length > 0 ? page[page.length - 1]!.row.rev : q.since;
  const head = (v!.results[0] as { rev_counter: number } | undefined)?.rev_counter ?? 0;
  return c.json({
    folders: page.filter((t) => t.kind === 'folder').map((t) => folderJson(t.row as FolderRow)),
    files: page.filter((t) => t.kind === 'file').map((t) => fileJson(t.row as FileRow)),
    nextSince,
    hasMore,
    rev: head,
  });
});

// ---- folders --------------------------------------------------------------------------------

drive.get('/folders/:id/children', async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const parent = id === 'root' ? null : id;
  const cond = parent === null ? 'IS NULL' : '= ?';
  const bind = parent === null ? [] : [parent];
  const [folders, files] = await db.batch([
    db
      .prepare(
        `SELECT * FROM folders WHERE parent_id ${cond} AND deleted = 0 AND trashed_at IS NULL`,
      )
      .bind(...bind),
    db
      .prepare(
        `SELECT * FROM files WHERE folder_id ${cond} AND deleted = 0 AND trashed_at IS NULL ORDER BY sort_time DESC`,
      )
      .bind(...bind),
  ]);
  return c.json({
    folders: (folders!.results as FolderRow[]).map(folderJson),
    files: (files!.results as FileRow[]).map(fileJson),
  });
});

drive.post('/folders', async (c) => {
  const b = parse(folderCreateSchema, await jsonBody(c.req.raw));
  const db = c.env.DB;
  const now = Date.now();
  await db.batch([
    db.prepare(BUMP_REV),
    db
      .prepare(
        `INSERT INTO folders (id, parent_id, name_enc, created_at, updated_at, rev)
         VALUES (?, ?, ?, ?, ?, ${REV_SQL}) ON CONFLICT (id) DO NOTHING`,
      )
      .bind(b.id, b.parentId, b.nameEnc, now, now),
  ]);
  return c.json(folderJson((await getFolder(db, b.id))!), 201);
});

drive.patch('/folders/:id', async (c) => {
  const id = c.req.param('id');
  const patch = parse(folderPatchSchema, await jsonBody(c.req.raw));
  const db = c.env.DB;
  if (!(await getFolder(db, id))) throw new ApiError(404, 'not_found', 'Folder not found.');
  await db.batch([db.prepare(BUMP_REV), folderPatchStmt(db, id, patch, Date.now())]);
  return c.json(folderJson((await getFolder(db, id))!));
});

// ---- files ----------------------------------------------------------------------------------

drive.post('/files', async (c) => {
  const b = parse(fileCreateSchema, await jsonBody(c.req.raw));
  const db = c.env.DB;
  const now = Date.now();
  try {
    await db.batch([
      db.prepare(BUMP_REV),
      db
        .prepare(
          `INSERT INTO files (id, folder_id, name_enc, mime_enc, extra_enc, kind, size_plain, size_enc,
                              chunk_count, fk_wrapped, dedup_mac, tg_parts, has_thumb, sort_time,
                              created_at, updated_at, rev)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${REV_SQL}) ON CONFLICT (id) DO NOTHING`,
        )
        .bind(
          b.id,
          b.folderId,
          b.nameEnc,
          b.mimeEnc,
          b.extraEnc ?? null,
          b.kind,
          b.sizePlain,
          b.sizeEnc,
          b.chunkCount,
          toBlob(fromB64u(b.fkWrapped)),
          b.dedupMac ? toBlob(fromB64u(b.dedupMac)) : null,
          JSON.stringify(b.tgParts),
          b.hasThumb || b.thumbEnc ? 1 : 0,
          b.sortTime,
          now,
          now,
        ),
      ...(b.thumbEnc
        ? [
            db
              .prepare(
                `INSERT OR REPLACE INTO thumbs (file_id, data_enc, rev) VALUES (?, ?, ${REV_SQL})`,
              )
              .bind(b.id, toBlob(fromB64u(b.thumbEnc))),
          ]
        : []),
    ]);
  } catch (e) {
    if (isUnique(e)) throw new ApiError(409, 'duplicate', 'A file with the same content exists.');
    throw e;
  }
  return c.json(fileJson((await getFile(db, b.id))!), 201);
});

/** Adds or replaces the encrypted thumbnail of an existing file (used to back-fill old uploads). */
drive.put('/files/:id/thumb', async (c) => {
  const id = c.req.param('id');
  const { thumbEnc } = parse(thumbPutSchema, await jsonBody(c.req.raw));
  const db = c.env.DB;
  if (!(await getFile(db, id))) throw new ApiError(404, 'not_found', 'File not found.');
  await db.batch([
    db
      .prepare(`INSERT OR REPLACE INTO thumbs (file_id, data_enc, rev) VALUES (?, ?, ${REV_SQL})`)
      .bind(id, toBlob(fromB64u(thumbEnc))),
    db.prepare('UPDATE files SET has_thumb = 1 WHERE id = ?').bind(id),
  ]);
  return c.json({ ok: true });
});

/** Batch lookup: returns the encrypted thumbnails that exist, keyed by file id. */
drive.post('/thumbs/get', async (c) => {
  const { ids } = parse(thumbsGetSchema, await jsonBody(c.req.raw));
  const marks = ids.map(() => '?').join(',');
  const rows = await c.env.DB.prepare(
    `SELECT file_id, data_enc FROM thumbs WHERE file_id IN (${marks})`,
  )
    .bind(...ids)
    .all<{ file_id: string; data_enc: unknown }>();
  const thumbs: Record<string, string> = {};
  for (const r of rows.results) thumbs[r.file_id] = toB64u(blobBytes(r.data_enc));
  return c.json({ thumbs });
});

drive.patch('/files/:id', async (c) => {
  const id = c.req.param('id');
  const patch = parse(filePatchSchema, await jsonBody(c.req.raw));
  const db = c.env.DB;
  if (!(await getFile(db, id))) throw new ApiError(404, 'not_found', 'File not found.');
  await db.batch([db.prepare(BUMP_REV), filePatchStmt(db, id, patch, Date.now())]);
  return c.json(fileJson((await getFile(db, id))!));
});

/** Tombstone. The client deletes the Telegram messages first. */
drive.delete('/files/:id', async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  if (!(await getFile(db, id))) throw new ApiError(404, 'not_found', 'File not found.');
  await db.batch([
    db.prepare(BUMP_REV),
    db
      .prepare(
        `UPDATE files SET deleted = 1, dedup_mac = NULL, updated_at = ?, rev = ${REV_SQL} WHERE id = ?`,
      )
      .bind(Date.now(), id),
    db.prepare('DELETE FROM thumbs WHERE file_id = ?').bind(id),
  ]);
  return c.json({ ok: true });
});

/** Tombstone for folders is done through batch/patch (trash) and DELETE after the subtree is gone. */
drive.delete('/folders/:id', async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  if (!(await getFolder(db, id))) throw new ApiError(404, 'not_found', 'Folder not found.');
  await db.batch([
    db.prepare(BUMP_REV),
    db
      .prepare(`UPDATE folders SET deleted = 1, updated_at = ?, rev = ${REV_SQL} WHERE id = ?`)
      .bind(Date.now(), id),
  ]);
  return c.json({ ok: true });
});

// ---- batch ----------------------------------------------------------------------------------

/** Up to 100 operations in one call, all sharing a single rev (bulk move/trash). */
drive.post('/batch', async (c) => {
  const { ops } = parse(batchSchema, await jsonBody(c.req.raw)) as BatchBody;
  const db = c.env.DB;
  const now = Date.now();
  const stmts = ops.map((o) =>
    o.op === 'patch_file'
      ? filePatchStmt(db, o.id, o.patch, now)
      : folderPatchStmt(db, o.id, o.patch, now),
  );
  await db.batch([db.prepare(BUMP_REV), ...stmts]);
  return c.json({ ok: true, count: ops.length });
});

// ---- trash, export, usage -------------------------------------------------------------------

drive.get('/trash', async (c) => {
  const db = c.env.DB;
  const [folders, files] = await db.batch([
    db.prepare('SELECT * FROM folders WHERE deleted = 0 AND trashed_at IS NOT NULL'),
    db.prepare('SELECT * FROM files WHERE deleted = 0 AND trashed_at IS NOT NULL'),
  ]);
  return c.json({
    folders: (folders!.results as FolderRow[]).map(folderJson),
    files: (files!.results as FileRow[]).map(fileJson),
  });
});

/** Full metadata dump (still encrypted) for backup. */
drive.get('/export', async (c) => {
  const db = c.env.DB;
  const [folders, files] = await db.batch([
    db.prepare('SELECT * FROM folders'),
    db.prepare('SELECT * FROM files'),
  ]);
  return c.json({
    exportedAt: Date.now(),
    folders: (folders!.results as FolderRow[]).map(folderJson),
    files: (files!.results as FileRow[]).map(fileJson),
  });
});

drive.get('/usage', async (c) => {
  const db = c.env.DB;
  const [f, d, t] = await db.batch([
    db.prepare(
      'SELECT COUNT(*) AS n, COALESCE(SUM(size_enc), 0) AS bytes FROM files WHERE deleted = 0',
    ),
    db.prepare('SELECT COUNT(*) AS n FROM folders WHERE deleted = 0'),
    db.prepare('SELECT COUNT(*) AS n FROM thumbs'),
  ]);
  const files = f!.results[0] as { n: number; bytes: number };
  const folders = d!.results[0] as { n: number };
  const thumbs = t!.results[0] as { n: number };
  return c.json({
    files: files.n,
    folders: folders.n,
    thumbs: thumbs.n,
    storedBytes: files.bytes,
    // ~1 KB per file row + ~15 KB per thumbnail, as budgeted in the plan.
    approxDbBytes: files.n * 1024 + folders.n * 512 + thumbs.n * 15 * 1024,
    syncPageSize: SYNC_PAGE_SIZE,
  });
});
