import {
  CHUNK_SIZE,
  ENC_CHUNK_SIZE,
  HEADER_SIZE,
  decryptChunk,
  fromB64u,
  parseHeader,
  unwrapFileKey,
  uuidToBytes,
  type Secret,
} from '@televault/shared';
import type { StoredPart, TelegramStorage } from './types';

export interface DownloadableFile {
  id: string;
  fkWrapped: string; // base64url
  chunkCount: number;
  sizePlain: number;
  tgParts: StoredPart[];
}

/** Random access to decrypted chunks of one file: the basis for download now, streaming later. */
export class ChunkReader {
  private constructor(
    private storage: TelegramStorage,
    private file: DownloadableFile,
    private fileKey: CryptoKey,
    private noncePrefix: Uint8Array,
  ) {}

  static async open(
    storage: TelegramStorage,
    mk: Secret,
    file: DownloadableFile,
  ): Promise<ChunkReader> {
    const fileKey = await unwrapFileKey(mk, fromB64u(file.fkWrapped), file.id);
    return ChunkReader.openWithKey(storage, fileKey, file);
  }

  /** For share links: the recipient holds the file key itself, not the vault's master key. */
  static async openWithKey(
    storage: TelegramStorage,
    fileKey: CryptoKey,
    file: DownloadableFile,
  ): Promise<ChunkReader> {
    const first = file.tgParts[0];
    if (!first) throw new Error('file has no parts');
    const header = parseHeader(await storage.readRange(first, 0, HEADER_SIZE));
    return new ChunkReader(storage, file, fileKey, header.noncePrefix);
  }

  /** Plaintext of chunk i. Throws CryptoError on any authentication failure. */
  async readChunk(i: number): Promise<Uint8Array> {
    const f = this.file;
    if (i < 0 || i >= f.chunkCount) throw new RangeError('chunk out of range');
    const part = f.tgParts.find((p) => i >= p.firstChunk && i < p.firstChunk + p.chunkCount);
    if (!part) throw new Error(`no part holds chunk ${i}`);
    const start =
      (part === f.tgParts[0] ? HEADER_SIZE : 0) + (i - part.firstChunk) * ENC_CHUNK_SIZE;
    const end = Math.min(start + ENC_CHUNK_SIZE, part.size);
    const stored = await this.storage.readRange(part, start, end);
    return decryptChunk(
      this.fileKey,
      uuidToBytes(f.id),
      this.noncePrefix,
      i,
      i === f.chunkCount - 1,
      stored,
    );
  }

  get plainSize(): number {
    return this.file.sizePlain;
  }
  get chunkSize(): number {
    return CHUNK_SIZE;
  }
}

/**
 * Plaintext bytes [start, end) of a file, fetching and decrypting only the chunks that cover them.
 * This is what lets a video start playing, and seek, without downloading the whole file.
 */
export async function readPlainRange(
  reader: ChunkReader,
  start: number,
  end: number,
): Promise<Uint8Array> {
  const total = reader.plainSize;
  const from = Math.max(0, Math.min(start, total));
  const to = Math.max(from, Math.min(end, total));
  const out = new Uint8Array(to - from);
  if (out.length === 0) return out;
  const first = Math.floor(from / CHUNK_SIZE);
  const last = Math.floor((to - 1) / CHUNK_SIZE);
  const chunks = await Promise.all(
    Array.from({ length: last - first + 1 }, (_, i) => reader.readChunk(first + i)),
  );
  let at = 0;
  chunks.forEach((c, i) => {
    const base = (first + i) * CHUNK_SIZE;
    const slice = c.subarray(Math.max(0, from - base), Math.min(c.length, to - base));
    out.set(slice, at);
    at += slice.length;
  });
  return out;
}

export interface DownloadSink {
  write(chunk: Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}

/** Fetch+decrypt up to `parallel` chunks ahead, but write strictly in order. */
export async function downloadFile(
  reader: ChunkReader,
  chunkCount: number,
  sink: DownloadSink,
  opts: {
    parallel?: number;
    onProgress?: (done: number, total: number) => void;
    signal?: AbortSignal;
  } = {},
): Promise<void> {
  const parallel = opts.parallel ?? 3;
  const inflight = new Map<number, Promise<Uint8Array>>();
  const launch = (i: number) => {
    if (i < chunkCount && !inflight.has(i)) {
      const p = reader.readChunk(i);
      p.catch(() => undefined); // surfaced when awaited in order
      inflight.set(i, p);
    }
  };
  let done = 0;
  try {
    for (let i = 0; i < Math.min(parallel, chunkCount); i++) launch(i);
    for (let i = 0; i < chunkCount; i++) {
      if (opts.signal?.aborted) throw new DOMException('Download cancelled', 'AbortError');
      const plain = await inflight.get(i)!;
      inflight.delete(i);
      launch(i + parallel);
      await sink.write(plain);
      done += plain.length;
      opts.onProgress?.(done, reader.plainSize);
    }
    await sink.close();
  } catch (e) {
    await sink.abort?.();
    throw e;
  }
}

/** Collects into memory: fine for small files, the fallback where no file-system sink exists. */
export class MemorySink implements DownloadSink {
  private parts: Uint8Array[] = [];
  async write(chunk: Uint8Array) {
    this.parts.push(chunk);
  }
  async close() {}
  blob(type = 'application/octet-stream'): Blob {
    return new Blob(this.parts as BlobPart[], { type });
  }
}
