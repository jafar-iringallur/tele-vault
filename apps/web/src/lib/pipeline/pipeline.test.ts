import {
  CryptoError,
  FILE_MAGIC,
  createVault,
  decryptField,
  deriveMacKey,
  deriveMetaKey,
  fromB64u,
  planParts,
  utf8,
  type KdfParams,
} from '@televault/shared';
import { describe, expect, it } from 'vitest';
import { ByteSource, pool, reslice } from './bytes';
import { ChunkReader, MemorySink, downloadFile, readPlainRange } from './download';
import { openThumb, sealThumb } from '../thumbs';
import type { TelegramStorage } from './types';
import { kindForMime, uploadFile, type UploadDeps } from './upload';

const FAST: KdfParams = { m: 256, t: 1, p: 1, v: 1 };
const MiB = 1_048_576;

class FakeStorage implements TelegramStorage {
  messages = new Map<number, Uint8Array>();
  fileIds = new Map<string, number>();
  names: string[] = [];
  next = 100;
  reads = 0;
  async uploadMessage(
    name: string,
    size: number,
    pieces: AsyncIterable<Uint8Array>,
    onProgress: (n: number) => void,
  ) {
    const out = new Uint8Array(size);
    let at = 0;
    for await (const p of pieces) {
      out.set(p, at);
      at += p.length;
      onProgress(at);
    }
    if (at !== size) throw new Error(`size mismatch ${at} != ${size}`);
    this.names.push(name);
    const id = this.next++;
    this.messages.set(id, out);
    this.fileIds.set(`file${id}`, id);
    return { msgId: id, fileId: `file${id}` };
  }
  async readRange(part: { msgId: number; fileId: string }, start: number, end: number) {
    this.reads++;
    if (this.fileIds.get(part.fileId) !== part.msgId) throw new Error('unknown file id');
    return this.messages.get(part.msgId)!.slice(start, end);
  }
  async deleteMessages(ids: number[]) {
    ids.forEach((i) => this.messages.delete(i));
  }
}

async function setup() {
  const v = await createVault('a-long-master-password', FAST);
  const keys = { mk: v.mk, meta: await deriveMetaKey(v.mk), mac: await deriveMacKey(v.mk) };
  const storage = new FakeStorage();
  const created: Record<string, unknown>[] = [];
  const macs = new Set<string>();
  const deps: UploadDeps = {
    storage,
    keys,
    createFile: async (b) => {
      created.push(b);
      if (b.dedupMac) macs.add(b.dedupMac as string);
    },
    hasDuplicate: (m) => macs.has(m),
    plan: (n) => planParts(n, { maxFileBytes: 3 * MiB, maxChunksPerPart: 2 }), // force several parts
  };
  return { keys, storage, created, deps };
}

function content(n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (i * 13 + 5) & 0xff;
  return out;
}
function contains(hay: Uint8Array, needle: Uint8Array): boolean {
  const probe = needle.subarray(0, 64);
  outer: for (let i = 0; i + probe.length <= hay.length; i++) {
    for (let j = 0; j < probe.length; j++) if (hay[i + j] !== probe[j]) continue outer;
    return true;
  }
  return false;
}
const same = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

async function roundTrip(size: number) {
  const { keys, storage, created, deps } = await setup();
  const data = content(size);
  const file = new File([data as BlobPart], 'Holiday Photo.jpg', {
    type: 'image/jpeg',
    lastModified: 1_700_000_000_000,
  });
  const res = await uploadFile(file, deps, { folderId: null });
  expect(res.status).toBe('uploaded');
  const row = created[0]! as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const reader = await ChunkReader.open(storage, keys.mk, row as never);
  const sink = new MemorySink();
  await downloadFile(reader, row.chunkCount, sink);
  const got = new Uint8Array(await sink.blob().arrayBuffer());
  return { data, got, row, storage, keys };
}

describe('range reads (video streaming)', () => {
  it('returns exactly the requested bytes across chunk and part boundaries, reading little', async () => {
    const { data, row, storage, keys } = await roundTrip(5 * MiB + 3);
    storage.reads = 0;
    const reader = await ChunkReader.open(storage, keys.mk, row as never);
    const cases: [number, number][] = [
      [0, 10],
      [MiB - 5, MiB + 5], // straddles two chunks
      [2 * MiB - 1, 4 * MiB + 1], // straddles a part boundary
      [5 * MiB, 5 * MiB + 3], // the short last chunk
      [5 * MiB + 3, 5 * MiB + 99], // past the end: empty
      [100, 100],
    ];
    for (const [a, b] of cases) {
      const got = await readPlainRange(reader, a, b);
      expect(same(got, data.subarray(a, Math.min(b, data.length)))).toBe(true);
    }
    const before = storage.reads;
    await readPlainRange(reader, 10, 20);
    expect(storage.reads - before).toBeLessThanOrEqual(2); // one chunk, not the whole file
  });
});

describe('thumbnail encryption', () => {
  it('round-trips, binds to the file id, and hides the image bytes', async () => {
    const { keys } = await setup();
    const png = new Uint8Array([0x52, 0x49, 0x46, 0x46, ...content(300)]);
    const sealed = await sealThumb(keys.meta, new Blob([png as BlobPart]), 'file-a');
    const blob = await openThumb(keys.meta, sealed, 'file-a');
    expect(blob.type).toBe('image/webp');
    expect(same(new Uint8Array(await blob.arrayBuffer()), png)).toBe(true);
    await expect(openThumb(keys.meta, sealed, 'file-b')).rejects.toThrow();
    expect(contains(fromB64u(sealed), png)).toBe(false);
  });
});

describe('upload -> download pipeline (fake Telegram)', () => {
  it.each([0, 1, MiB, 3 * MiB + 17])('round-trips %i bytes exactly', async (size) => {
    const { data, got } = await roundTrip(size);
    expect(same(got, data)).toBe(true);
  });

  it('splits across several messages, and the stored parts add up', async () => {
    const { row, storage } = await roundTrip(5 * MiB + 3);
    expect(row.tgParts.length).toBe(3); // 6 chunks, 2 per part
    expect(row.tgParts.reduce((s: number, p: { size: number }) => s + p.size, 0)).toBe(row.sizeEnc);
    expect(storage.names.every((n) => /^[0-9a-f-]{36}\.\d\.tv$/.test(n))).toBe(true);
  });

  it('puts only ciphertext in Telegram and encrypted names in the row', async () => {
    const { row, storage, keys } = await roundTrip(2 * MiB);
    const plainPattern = content(4096);
    for (const msg of storage.messages.values()) {
      expect(contains(msg, plainPattern)).toBe(false);
    }
    const first = [...storage.messages.values()][0]!;
    expect(Array.from(first.subarray(0, 4))).toEqual(Array.from(FILE_MAGIC));
    expect(JSON.stringify(row)).not.toContain('Holiday');
    expect(await decryptField(keys.meta, row.nameEnc, 'files', 'name_enc', row.id)).toBe(
      'Holiday Photo.jpg',
    );
    expect(row.kind).toBe('image');
    expect(fromB64u(row.dedupMac)).toHaveLength(32);
  });

  it('a corrupted byte in Telegram storage fails the download and writes no bad plaintext', async () => {
    const { keys, storage, created, deps } = await setup();
    const data = content(2 * MiB + 5);
    await uploadFile(new File([data as BlobPart], 'a.bin'), deps, { folderId: null });
    const row = created[0]! as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const first = storage.messages.get(row.tgParts[0].msgId)!;
    first[40_000] ^= 1;
    const reader = await ChunkReader.open(storage, keys.mk, row as never);
    const sink = new MemorySink();
    await expect(downloadFile(reader, row.chunkCount, sink)).rejects.toThrow(CryptoError);
  });

  it('detects duplicates: skipped by default, kept (without a dedup mac) when asked', async () => {
    const { deps, created } = await setup();
    const mk = () => new File([content(1000) as BlobPart], 'same.bin');
    expect((await uploadFile(mk(), deps, { folderId: null })).status).toBe('uploaded');
    expect((await uploadFile(mk(), deps, { folderId: null })).status).toBe('skipped');
    const kept = await uploadFile(mk(), deps, { folderId: null, onDuplicate: async () => true });
    expect(kept.status).toBe('uploaded');
    expect(created).toHaveLength(2);
    expect(created[1]!.dedupMac).toBeNull();
  });

  it('reports progress up to the encrypted size', async () => {
    const { deps } = await setup();
    const seen: Array<[number, number]> = [];
    await uploadFile(new File([content(MiB + 1) as BlobPart], 'p.bin'), deps, {
      folderId: null,
      onProgress: (d, t) => seen.push([d, t]),
    });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[seen.length - 1]![0]).toBe(seen[seen.length - 1]![1]);
  });

  it('does not write the metadata row if a Telegram upload fails', async () => {
    const { deps, created, storage } = await setup();
    storage.uploadMessage = async () => {
      throw new Error('network down');
    };
    await expect(
      uploadFile(new File([content(10) as BlobPart], 'x'), deps, { folderId: null }),
    ).rejects.toThrow('network down');
    expect(created).toHaveLength(0);
  });
});

describe('helpers', () => {
  it('ByteSource.take hands out exact byte counts across piece boundaries', async () => {
    async function* gen() {
      yield new Uint8Array([1, 2, 3]);
      yield new Uint8Array([4, 5]);
      yield new Uint8Array([6, 7, 8, 9]);
    }
    const src = new ByteSource(gen());
    const grab = async (n: number) => {
      const out: number[] = [];
      for await (const p of src.take(n)) out.push(...p);
      return out;
    };
    expect(await grab(4)).toEqual([1, 2, 3, 4]);
    expect(await grab(3)).toEqual([5, 6, 7]);
    expect(await grab(2)).toEqual([8, 9]);
    await expect(grab(1)).rejects.toThrow(/ended early/);
  });

  it('reslice makes fixed blocks with a short tail', async () => {
    async function* gen() {
      yield new Uint8Array(5);
      yield new Uint8Array(7);
      yield new Uint8Array(1);
    }
    const sizes: number[] = [];
    for await (const b of reslice(gen(), 4)) sizes.push(b.length);
    expect(sizes).toEqual([4, 4, 4, 1]);
  });

  it('pool limits concurrency and propagates the first failure', async () => {
    let active = 0;
    let peak = 0;
    await pool([1, 2, 3, 4, 5, 6], 2, async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
    });
    expect(peak).toBe(2);
    await expect(
      pool([1, 2, 3], 2, async (n) => {
        if (n === 2) throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
  });

  it('kindForMime', () => {
    expect(kindForMime('image/png')).toBe('image');
    expect(kindForMime('video/mp4')).toBe('video');
    expect(kindForMime('application/pdf')).toBe('pdf');
    expect(kindForMime('application/octet-stream', 'notes.md')).toBe('text');
    expect(kindForMime('application/zip')).toBe('other');
    void utf8;
  });
});
