import { displayable } from './heic';
import {
  fromB64u,
  importFileKey,
  openSharePayload,
  sharePasswordMaterial,
  toB64u,
  unwrapShareKey,
  type SharePayload,
  type SharePayloadItem,
} from '@televault/shared';
import { ApiHttpError, api } from './api/client';
import type { PublicShare } from './api/types';
import { deriveInWorker } from './crypto/kdf';
import type { DFile } from './drive/store';
import { ChunkReader, MemorySink, downloadFile } from './pipeline/download';
import type { PartRef, TelegramStorage } from './pipeline/types';
import { tgRetry } from './telegram/retry';

type Open = Extract<PublicShare, { locked: false }>;
export type Locked = Extract<PublicShare, { locked: true }>;

/** Parts read through the link, one whole part at a time (the Bot API cannot do ranges). */
class PublicStorage implements TelegramStorage {
  private parts = new Map<string, Uint8Array>();
  private inflight = new Map<string, Promise<Uint8Array>>();
  constructor(
    private id: string,
    private proof: string | null,
  ) {}

  private fetchPart(p: PartRef) {
    const key = `${p.fileId}:${p.msgId}`;
    const hit = this.parts.get(key);
    if (hit) return Promise.resolve(hit);
    let pr = this.inflight.get(key);
    if (!pr) {
      // PartRef.fileId carries the vault file id here: the Worker keeps the Telegram id.
      pr = tgRetry(() => api.publicPart(this.id, p.fileId, p.msgId, this.proof))
        .then((b) => {
          this.parts.set(key, b);
          while (this.parts.size > 3) this.parts.delete(this.parts.keys().next().value!);
          return b;
        })
        .finally(() => this.inflight.delete(key));
      this.inflight.set(key, pr);
    }
    return pr;
  }
  async readRange(part: PartRef, start: number, end: number) {
    const bytes = await this.fetchPart(part);
    if (end > bytes.length) throw new Error('A stored file part is shorter than expected.');
    return bytes.slice(start, end);
  }
  async uploadMessage(): Promise<PartRef> {
    throw new Error('read-only');
  }
  async deleteMessages(): Promise<void> {
    throw new Error('read-only');
  }
}

export interface SharedBundle {
  id: string;
  payload: SharePayload;
  /** Items that still exist. */
  items: SharePayloadItem[];
  expiresAt: number | null;
  kind: 'file' | 'folder' | 'selection';
  storage: PublicStorage;
  files: Map<string, Open['files'][number]>;
}

export type Head =
  | { state: 'locked'; info: Locked }
  | { state: 'open'; data: Open }
  | { state: 'error'; code: string; message: string };

export async function fetchHead(id: string): Promise<Head> {
  try {
    const r = await api.publicShare(id, null);
    return r.locked ? { state: 'locked', info: r } : { state: 'open', data: r };
  } catch (e) {
    const err = e instanceof ApiHttpError ? e : null;
    return {
      state: 'error',
      code: err?.code ?? 'error',
      message: err?.message ?? 'Something went wrong.',
    };
  }
}

async function build(id: string, data: Open, sk: Uint8Array, proof: string | null) {
  const payload = await openSharePayload(sk, id, fromB64u(data.payloadEnc));
  const files = new Map(data.files.map((f) => [f.id, f]));
  return {
    id,
    payload,
    items: payload.items.filter((i) => files.has(i.id)),
    expiresAt: data.expiresAt,
    kind: data.kind,
    storage: new PublicStorage(id, proof),
    files,
  } satisfies SharedBundle;
}

/** Link without a password: the key is in the #fragment. */
export async function openWithFragment(id: string, data: Open, fragment: string) {
  let sk: Uint8Array;
  try {
    sk = fromB64u(fragment);
  } catch {
    throw new Error('This link is incomplete. Ask for the full link.');
  }
  try {
    return await build(id, data, sk, null);
  } catch {
    throw new Error('This link is incomplete or damaged. Ask for the full link.');
  }
}

/** Link with a password. Throws ApiHttpError('wrong_password') for a wrong one. */
export async function openWithPassword(id: string, info: Locked, password: string) {
  const secret = await deriveInWorker(password, fromB64u(info.salt), info.params);
  const { wrap, proof } = await sharePasswordMaterial(secret);
  const p = toB64u(proof);
  const r = await api.publicShare(id, p);
  if (r.locked || !r.skWrapped) throw new Error('Unexpected response.');
  const sk = await unwrapShareKey(wrap, fromB64u(r.skWrapped), id);
  return build(id, r, sk, p);
}

// ---- reading an item -------------------------------------------------------------------------

export const asDFile = (b: SharedBundle, i: SharePayloadItem): DFile => {
  const f = b.files.get(i.id)!;
  return {
    id: i.id,
    folderId: null,
    name: i.name,
    mime: i.mime,
    kind: i.kind,
    sizePlain: f.sizePlain,
    sizeEnc: 0,
    chunkCount: f.chunkCount,
    fkWrapped: '',
    dedupMac: null,
    tgParts: [],
    favorite: false,
    sortTime: 0,
    trashedAt: null,
    createdAt: 0,
    updatedAt: 0,
    rev: 0,
  };
};

export async function itemReader(b: SharedBundle, i: SharePayloadItem): Promise<ChunkReader> {
  const f = b.files.get(i.id)!;
  const key = await importFileKey(fromB64u(i.fk));
  return ChunkReader.openWithKey(b.storage, key, {
    id: i.id,
    fkWrapped: '',
    chunkCount: f.chunkCount,
    sizePlain: f.sizePlain,
    tgParts: f.parts.map((p) => ({ ...p, fileId: i.id })),
  });
}

const mimeOf = (i: SharePayloadItem) =>
  i.mime && i.mime !== 'application/octet-stream' ? i.mime : 'application/octet-stream';

export async function readItemBlob(
  b: SharedBundle,
  i: SharePayloadItem,
  onProgress?: (done: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const reader = await itemReader(b, i);
  const sink = new MemorySink();
  await downloadFile(reader, chunkCountOf(b, i), sink, {
    signal,
    onProgress: (d) => onProgress?.(d),
  });
  const blob = sink.blob(mimeOf(i));
  return i.kind === 'image' ? displayable(blob, mimeOf(i), i.name) : blob;
}
const chunkCountOf = (b: SharedBundle, i: SharePayloadItem) => b.files.get(i.id)!.chunkCount;

/** Save an item to the device (a save dialog where the browser has one, else a download). */
export async function saveItem(
  b: SharedBundle,
  i: SharePayloadItem,
  o: { onProgress?: (done: number) => void; memory?: boolean } = {},
): Promise<void> {
  const picker = (
    window as unknown as {
      showSaveFilePicker?: (x: { suggestedName: string }) => Promise<{
        createWritable(): Promise<{
          write(c: Uint8Array): Promise<void>;
          close(): Promise<void>;
          abort(): Promise<void>;
        }>;
      }>;
    }
  ).showSaveFilePicker;
  const reader = await itemReader(b, i);
  if (picker && !o.memory) {
    const w = await (await picker({ suggestedName: i.name })).createWritable();
    await downloadFile(
      reader,
      chunkCountOf(b, i),
      { write: (c) => w.write(c), close: () => w.close(), abort: () => w.abort() },
      { onProgress: (d) => o.onProgress?.(d) },
    );
    return;
  }
  const sink = new MemorySink();
  await downloadFile(reader, chunkCountOf(b, i), sink, { onProgress: (d) => o.onProgress?.(d) });
  const url = URL.createObjectURL(sink.blob(mimeOf(i)));
  const a = document.createElement('a');
  a.href = url;
  a.download = i.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
