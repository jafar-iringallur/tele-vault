import { createSHA256 } from 'hash-wasm';
import {
  dedupMac,
  encryptField,
  encryptFileStream,
  encryptJson,
  importFileKey,
  generateKeyBytes,
  planParts,
  toB64u,
  uuidToBytes,
  uuidv7,
  wrapFileKey,
  type FilePlan,
  type Secret,
} from '@televault/shared';
import { makeThumb, sealThumb } from '../thumbs';
import { takenAt } from '../photoDate';
import { ByteSource, streamToAsync } from './bytes';
import type { StoredPart, TelegramStorage } from './types';

export type FileKind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'other';

export function kindForMime(mime: string, name = ''): FileKind {
  if (mime.startsWith('image/') || /\.(heic|heif)$/i.test(name)) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf';
  if (mime.startsWith('text/') || /\.(txt|md|json|csv|log|ya?ml|xml)$/i.test(name)) return 'text';
  return 'other';
}

export interface UploadKeys {
  mk: Secret;
  meta: CryptoKey;
  mac: CryptoKey;
}

export interface UploadDeps {
  storage: TelegramStorage;
  keys: UploadKeys;
  /** POST /v1/files. Throws on failure; the caller decides about retry / pending records. */
  createFile(body: Record<string, unknown>): Promise<unknown>;
  /** True when a live file with this dedup MAC (base64url) is already in the vault. */
  hasDuplicate(dedupMacB64: string): boolean;
  /** Override for tests (small parts). */
  plan?: (plainSize: number) => FilePlan;
}

export interface UploadOptions {
  folderId: string | null;
  onProgress?: (done: number, total: number) => void;
  /** Asked when the content already exists. Return true to keep both. */
  onDuplicate?: () => Promise<boolean>;
  signal?: AbortSignal;
}

export type UploadResult =
  { status: 'uploaded'; id: string; body: Record<string, unknown> } | { status: 'skipped' };

/** SHA-256 of the plaintext, streamed. */
export async function hashFile(file: Blob): Promise<Uint8Array> {
  const h = await createSHA256();
  h.init();
  for await (const piece of streamToAsync(file.stream() as ReadableStream<Uint8Array>)) {
    h.update(piece);
  }
  return h.digest('binary');
}

export async function uploadFile(
  file: File,
  deps: UploadDeps,
  opts: UploadOptions,
): Promise<UploadResult> {
  const { storage, keys } = deps;
  const id = uuidv7();

  // 1. Hash for duplicate detection (one cheap local read), then ask if it already exists.
  let mac: string | null = toB64u(await dedupMac(keys.mac, await hashFile(file)));
  if (deps.hasDuplicate(mac)) {
    const keepBoth = opts.onDuplicate ? await opts.onDuplicate() : false;
    if (!keepBoth) return { status: 'skipped' };
    mac = null; // the unique index allows only one live row per MAC
  }

  // 2. Keys and plan.
  const fkRaw = generateKeyBytes();
  const fileKey = await importFileKey(fkRaw);
  const fkWrapped = await wrapFileKey(keys.mk, fkRaw, id);
  fkRaw.fill(0);
  const plan = (deps.plan ?? planParts)(file.size);

  // 3. Stream-encrypt and send each planned part as one Telegram message.
  const encrypted = new ByteSource(
    encryptFileStream({
      fileKey,
      fileId: uuidToBytes(id),
      source: streamToAsync(file.stream() as ReadableStream<Uint8Array>),
    }),
  );
  let sentBefore = 0;
  const parts: StoredPart[] = [];
  for (const part of plan.parts) {
    const ref = await storage.uploadMessage(
      `${id}.${part.index}.tv`,
      part.size,
      encrypted.take(part.size),
      (n) => opts.onProgress?.(sentBefore + n, plan.encSize),
      opts.signal,
    );
    sentBefore += part.size;
    parts.push({
      msgId: ref.msgId,
      fileId: ref.fileId,
      size: part.size,
      firstChunk: part.firstChunk,
      chunkCount: part.chunkCount,
    });
  }

  // 4. Only now (every part sent) write the metadata row.
  const mime = file.type || 'application/octet-stream';
  const kind = kindForMime(mime, file.name);
  const taken = await takenAt(file);
  // A small encrypted preview image for the gallery. Best effort: a failure never blocks the upload.
  const thumb = await makeThumb(file, kind).catch(() => null);
  const thumbEnc = thumb ? await sealThumb(keys.meta, thumb, id) : undefined;
  const body = {
    id,
    folderId: opts.folderId,
    nameEnc: await encryptField(keys.meta, file.name, 'files', 'name_enc', id),
    mimeEnc: await encryptField(keys.meta, mime, 'files', 'mime_enc', id),
    extraEnc: await encryptJson(
      keys.meta,
      { mtime: file.lastModified || null, taken },
      'files',
      'extra_enc',
      id,
    ),
    kind,
    sizePlain: file.size,
    sizeEnc: plan.encSize,
    chunkCount: plan.chunkCount,
    fkWrapped: toB64u(fkWrapped),
    dedupMac: mac,
    tgParts: parts,
    hasThumb: Boolean(thumbEnc),
    ...(thumbEnc ? { thumbEnc } : {}),
    sortTime: taken,
  };
  await deps.createFile(body);
  return { status: 'uploaded', id, body };
}
