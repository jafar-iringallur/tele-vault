import { toB64u } from '@televault/shared';
import { z } from 'zod';
import { ApiError } from './errors';

/** D1 returns BLOBs as ArrayBuffer, Uint8Array or number[] depending on the path. */
export function blobBytes(v: unknown): Uint8Array {
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (Array.isArray(v)) return Uint8Array.from(v as number[]);
  throw new Error('not a blob');
}

export const blobB64 = (v: unknown): string | null => (v == null ? null : toB64u(blobBytes(v)));

/** Bind-ready copy of bytes as an ArrayBuffer. */
export const toBlob = (b: Uint8Array): ArrayBuffer =>
  b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

export function parse<S extends z.ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const r = schema.safeParse(data);
  if (!r.success) {
    // Report field paths only; never echo submitted values (they may be encrypted fields).
    const where = r.error.issues.map((i) => i.path.join('.') || '(body)').join(', ');
    throw new ApiError(400, 'invalid_request', `Invalid fields: ${where}`);
  }
  return r.data;
}

export async function jsonBody(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new ApiError(400, 'invalid_json', 'Body must be JSON.');
  }
}

/** Statement that bumps the global revision; later statements read it back via REV_SQL. */
export const BUMP_REV = 'UPDATE vault SET rev_counter = rev_counter + 1 WHERE id = 1';
export const REV_SQL = '(SELECT rev_counter FROM vault WHERE id = 1)';

export interface FolderRow {
  id: string;
  parent_id: string | null;
  name_enc: string;
  created_at: number;
  updated_at: number;
  trashed_at: number | null;
  deleted: number;
  rev: number;
}

export interface FileRow {
  id: string;
  folder_id: string | null;
  name_enc: string;
  mime_enc: string;
  extra_enc: string | null;
  kind: string;
  size_plain: number;
  size_enc: number;
  chunk_size: number;
  chunk_count: number;
  fk_wrapped: unknown;
  dedup_mac: unknown;
  tg_parts: string;
  has_thumb: number;
  favorite: number;
  sort_time: number;
  created_at: number;
  updated_at: number;
  trashed_at: number | null;
  deleted: number;
  rev: number;
}

export const folderJson = (r: FolderRow) => ({
  id: r.id,
  parentId: r.parent_id,
  nameEnc: r.name_enc,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  trashedAt: r.trashed_at,
  deleted: r.deleted === 1,
  rev: r.rev,
});

export const fileJson = (r: FileRow) => ({
  id: r.id,
  folderId: r.folder_id,
  nameEnc: r.name_enc,
  mimeEnc: r.mime_enc,
  extraEnc: r.extra_enc,
  kind: r.kind,
  sizePlain: r.size_plain,
  sizeEnc: r.size_enc,
  chunkSize: r.chunk_size,
  chunkCount: r.chunk_count,
  fkWrapped: blobB64(r.fk_wrapped),
  dedupMac: blobB64(r.dedup_mac),
  tgParts: JSON.parse(r.tg_parts) as unknown,
  hasThumb: r.has_thumb === 1,
  favorite: r.favorite === 1,
  sortTime: r.sort_time,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  trashedAt: r.trashed_at,
  deleted: r.deleted === 1,
  rev: r.rev,
});
