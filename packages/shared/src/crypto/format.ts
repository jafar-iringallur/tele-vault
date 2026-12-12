import {
  CHUNK_SIZE,
  ENC_CHUNK_SIZE,
  FILE_FORMAT_VERSION,
  FILE_ID_BYTES,
  FILE_MAGIC,
  GCM_TAG_SIZE,
  HEADER_SIZE,
  MAX_CHUNKS_PER_PART,
  NONCE_PREFIX_SIZE,
  TG_MAX_FILE_BYTES,
} from '../constants';
import { CryptoError, bs, concat, randomBytes, readU32be, u32be } from './bytes';

// ---- Header (32 bytes) ---------------------------------------------------
// magic "TVLT"(4) | version(1) | reserved(3) | chunk size u32 BE(4) | nonce prefix(8) | zeros(12)

export interface FileHeader {
  version: number;
  chunkSize: number;
  noncePrefix: Uint8Array;
}

export function writeHeader(noncePrefix: Uint8Array, chunkSize = CHUNK_SIZE): Uint8Array {
  if (noncePrefix.length !== NONCE_PREFIX_SIZE) throw new CryptoError('bad nonce prefix length');
  const h = new Uint8Array(HEADER_SIZE);
  h.set(FILE_MAGIC, 0);
  h[4] = FILE_FORMAT_VERSION;
  h.set(u32be(chunkSize), 8);
  h.set(noncePrefix, 12);
  return h;
}

export function parseHeader(bytes: Uint8Array): FileHeader {
  if (bytes.length < HEADER_SIZE) throw new CryptoError('file header truncated');
  for (let i = 0; i < FILE_MAGIC.length; i++) {
    if (bytes[i] !== FILE_MAGIC[i]) throw new CryptoError('not a TeleVault file (bad magic)');
  }
  const version = bytes[4]!;
  if (version !== FILE_FORMAT_VERSION) throw new CryptoError(`unsupported file version ${version}`);
  for (let i = 5; i < 8; i++) if (bytes[i] !== 0) throw new CryptoError('reserved bytes not zero');
  for (let i = 20; i < HEADER_SIZE; i++) {
    if (bytes[i] !== 0) throw new CryptoError('reserved bytes not zero');
  }
  const chunkSize = readU32be(bytes, 8);
  if (chunkSize !== CHUNK_SIZE) throw new CryptoError(`unsupported chunk size ${chunkSize}`);
  return { version, chunkSize, noncePrefix: bytes.slice(12, 12 + NONCE_PREFIX_SIZE) };
}

// ---- Offsets and part planning ------------------------------------------

export const chunkCountFor = (plainSize: number): number =>
  Math.max(1, Math.ceil(plainSize / CHUNK_SIZE));

export const encryptedSizeFor = (plainSize: number): number =>
  HEADER_SIZE + plainSize + chunkCountFor(plainSize) * GCM_TAG_SIZE;

/** Byte offset of chunk i inside the whole encrypted file (header included). */
export const chunkOffset = (index: number): number => HEADER_SIZE + index * ENC_CHUNK_SIZE;

/** Which chunk a plaintext byte offset falls in (for Range requests). */
export const chunkIndexForPlainOffset = (plainOffset: number): number =>
  Math.floor(plainOffset / CHUNK_SIZE);

export interface PartPlan {
  index: number;
  firstChunk: number;
  chunkCount: number;
  /** Bytes of this part as stored in Telegram (part 0 includes the 32-byte header). */
  size: number;
}

export interface FilePlan {
  chunkCount: number;
  encSize: number;
  parts: PartPlan[];
}

/** Split at chunk boundaries only when the encrypted size exceeds the Telegram limit. */
export function planParts(
  plainSize: number,
  limits: { maxFileBytes: number; maxChunksPerPart: number } = {
    maxFileBytes: TG_MAX_FILE_BYTES,
    maxChunksPerPart: MAX_CHUNKS_PER_PART,
  },
): FilePlan {
  if (!Number.isInteger(plainSize) || plainSize < 0) throw new CryptoError('invalid size');
  const chunkCount = chunkCountFor(plainSize);
  const encSize = encryptedSizeFor(plainSize);
  const lastChunkEnc = plainSize - (chunkCount - 1) * CHUNK_SIZE + GCM_TAG_SIZE;
  const perPart = encSize > limits.maxFileBytes ? limits.maxChunksPerPart : chunkCount;

  const parts: PartPlan[] = [];
  for (let first = 0, i = 0; first < chunkCount; first += perPart, i++) {
    const n = Math.min(perPart, chunkCount - first);
    const hasLast = first + n === chunkCount;
    const size =
      (i === 0 ? HEADER_SIZE : 0) +
      (hasLast ? (n - 1) * ENC_CHUNK_SIZE + lastChunkEnc : n * ENC_CHUNK_SIZE);
    parts.push({ index: i, firstChunk: first, chunkCount: n, size });
  }
  return { chunkCount, encSize, parts };
}

// ---- Chunk encryption -----------------------------------------------------

function chunkIv(noncePrefix: Uint8Array, index: number): Uint8Array {
  return concat(noncePrefix, u32be(index));
}

/** AAD = fileId(16) || chunk index u32 BE || isLast(1). Blocks reorder, swap and truncation. */
function chunkAad(fileId: Uint8Array, index: number, isLast: boolean): Uint8Array {
  return concat(fileId, u32be(index), new Uint8Array([isLast ? 1 : 0]));
}

function checkFileId(fileId: Uint8Array): void {
  if (fileId.length !== FILE_ID_BYTES) throw new CryptoError('file id must be 16 bytes');
}

export async function encryptChunk(
  fileKey: CryptoKey,
  fileId: Uint8Array,
  noncePrefix: Uint8Array,
  index: number,
  isLast: boolean,
  plaintext: Uint8Array,
): Promise<Uint8Array> {
  checkFileId(fileId);
  if (plaintext.length > CHUNK_SIZE) throw new CryptoError('chunk too large');
  return new Uint8Array(
    await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: bs(chunkIv(noncePrefix, index)),
        additionalData: bs(chunkAad(fileId, index, isLast)),
      },
      fileKey,
      bs(plaintext),
    ),
  );
}

/** Throws CryptoError on any authentication failure; never returns partial plaintext. */
export async function decryptChunk(
  fileKey: CryptoKey,
  fileId: Uint8Array,
  noncePrefix: Uint8Array,
  index: number,
  isLast: boolean,
  stored: Uint8Array,
): Promise<Uint8Array> {
  checkFileId(fileId);
  if (stored.length < GCM_TAG_SIZE || stored.length > ENC_CHUNK_SIZE) {
    throw new CryptoError('chunk has an invalid size');
  }
  try {
    return new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: bs(chunkIv(noncePrefix, index)),
          additionalData: bs(chunkAad(fileId, index, isLast)),
        },
        fileKey,
        bs(stored),
      ),
    );
  } catch {
    throw new CryptoError(`chunk ${index} failed authentication: corrupted or tampered`);
  }
}

// ---- Streaming -------------------------------------------------------------

/** Re-slices an arbitrary byte stream into fixed-size units, always holding the final unit back. */
async function* fixedUnits(
  source: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  unit: number,
): AsyncGenerator<{ data: Uint8Array; isLast: boolean }> {
  let pending: Uint8Array[] = [];
  let pendingLen = 0;

  const take = (n: number): Uint8Array => {
    const out = new Uint8Array(n);
    let filled = 0;
    while (filled < n) {
      const head = pending[0]!;
      const need = n - filled;
      if (head.length <= need) {
        out.set(head, filled);
        filled += head.length;
        pending.shift();
      } else {
        out.set(head.subarray(0, need), filled);
        pending[0] = head.subarray(need);
        filled += need;
      }
    }
    pendingLen -= n;
    return out;
  };

  for await (const piece of source) {
    if (piece.length === 0) continue;
    pending.push(piece);
    pendingLen += piece.length;
    // Strictly greater: the unit that ends exactly at EOF must still be emitted as the last one.
    while (pendingLen > unit) yield { data: take(unit), isLast: false };
  }
  yield { data: take(pendingLen), isLast: true };
  pending = [];
}

export interface EncryptStreamOptions {
  fileKey: CryptoKey;
  /** 16 raw bytes of the file's UUID. */
  fileId: Uint8Array;
  source: AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
  noncePrefix?: Uint8Array;
}

/** Yields the 32-byte header, then one encrypted chunk at a time. An empty file has one empty chunk. */
export async function* encryptFileStream(opts: EncryptStreamOptions): AsyncGenerator<Uint8Array> {
  checkFileId(opts.fileId);
  const noncePrefix = opts.noncePrefix ?? randomBytes(NONCE_PREFIX_SIZE);
  yield writeHeader(noncePrefix);
  let index = 0;
  for await (const unit of fixedUnits(opts.source, CHUNK_SIZE)) {
    yield await encryptChunk(
      opts.fileKey,
      opts.fileId,
      noncePrefix,
      index++,
      unit.isLast,
      unit.data,
    );
  }
}

export interface DecryptStreamOptions {
  fileKey: CryptoKey;
  fileId: Uint8Array;
  /** The whole encrypted file (all parts concatenated in order), as byte pieces of any size. */
  source: AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
}

export async function* decryptFileStream(opts: DecryptStreamOptions): AsyncGenerator<Uint8Array> {
  checkFileId(opts.fileId);
  // Header first, then the body in ENC_CHUNK_SIZE units.
  const iterator = (
    Symbol.asyncIterator in opts.source
      ? (opts.source as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]()
      : toAsync(opts.source as Iterable<Uint8Array>)
  ) as AsyncIterator<Uint8Array>;

  let headerBuf: Uint8Array = new Uint8Array(0);
  let leftover: Uint8Array = new Uint8Array(0);
  while (headerBuf.length < HEADER_SIZE) {
    const r = await iterator.next();
    if (r.done) throw new CryptoError('file header truncated');
    headerBuf = concat(headerBuf, r.value);
  }
  const header = parseHeader(headerBuf);
  leftover = headerBuf.subarray(HEADER_SIZE);

  async function* body(): AsyncGenerator<Uint8Array> {
    if (leftover.length > 0) yield leftover;
    for (;;) {
      const r = await iterator.next();
      if (r.done) return;
      yield r.value;
    }
  }

  let index = 0;
  for await (const unit of fixedUnits(body(), ENC_CHUNK_SIZE)) {
    yield await decryptChunk(
      opts.fileKey,
      opts.fileId,
      header.noncePrefix,
      index++,
      unit.isLast,
      unit.data,
    );
  }
}

async function* toAsync<T>(it: Iterable<T>): AsyncGenerator<T> {
  for (const x of it) yield x;
}

// ---- Whole-buffer helpers (tests, small files, thumbnails) -----------------

export async function encryptBuffer(
  fileKey: CryptoKey,
  fileId: Uint8Array,
  plaintext: Uint8Array,
  noncePrefix?: Uint8Array,
): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for await (const p of encryptFileStream({ fileKey, fileId, source: [plaintext], noncePrefix })) {
    parts.push(p);
  }
  return concat(...parts);
}

export async function decryptBuffer(
  fileKey: CryptoKey,
  fileId: Uint8Array,
  encrypted: Uint8Array,
): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for await (const p of decryptFileStream({ fileKey, fileId, source: [encrypted] })) parts.push(p);
  return concat(...parts);
}
