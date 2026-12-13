import { THUMBS_PER_REQUEST } from '@televault/shared';
import { api } from './api/client';
import { cache } from './cache/db';
import type { DFile } from './drive/store';
import { displayable } from './heic';
import { imageThumb, openThumb, sealThumb } from './thumbs';
import { ChunkReader, MemorySink, downloadFile } from './pipeline/download';
import { onLock, requireKeys } from './session';
import { getStorage } from './telegram/storage';

const THUMB_MAX_BYTES = 15_000_000;
export const PREVIEW_MAX_BYTES = 200_000_000;

const DEFAULT_MIME: Record<string, string> = {
  image: 'image/jpeg',
  video: 'video/mp4',
  audio: 'audio/mpeg',
  pdf: 'application/pdf',
  text: 'text/plain',
};

export const isPreviewable = (f: DFile) => f.kind in DEFAULT_MIME;

const mimeOf = (f: DFile) =>
  f.mime && f.mime !== 'application/octet-stream' ? f.mime : (DEFAULT_MIME[f.kind] ?? f.mime);

export async function readBlob(
  file: DFile,
  onProgress?: (done: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const { mk } = requireKeys();
  const reader = await ChunkReader.open(await getStorage(), mk, file);
  const sink = new MemorySink();
  await downloadFile(reader, file.chunkCount, sink, {
    signal,
    onProgress: (done) => onProgress?.(done),
  });
  const blob = sink.blob(mimeOf(file));
  return file.kind === 'image' ? displayable(blob, mimeOf(file), file.name) : blob;
}

/** The decrypted grid thumbnail of an image, or null when there is none (never generates one). */
export async function getThumbBlob(file: DFile): Promise<Blob | null> {
  const { meta } = requireKeys();
  let sealed = (await cache.getThumbs([file.id]))[file.id];
  if (!sealed) {
    sealed = (await api.getThumbs([file.id])).thumbs[file.id];
    if (sealed) await cache.putThumbs({ [file.id]: sealed });
  }
  return sealed ? openThumb(meta, sealed, file.id) : null;
}

// ---- full-size previews ---------------------------------------------------------------------

interface Entry {
  promise: Promise<string>;
  ctrl: AbortController;
  subs: Set<(done: number) => void>;
  refs: number;
  settled: boolean;
}
const full = new Map<string, Entry>(); // insertion order = LRU order
const FULL_KEEP = 8;

function evict() {
  while (full.size > FULL_KEEP) {
    const [id, e] = full.entries().next().value as [string, Entry];
    if (e.refs > 0) break;
    full.delete(id);
    if (e.settled) void e.promise.then((u) => setTimeout(() => URL.revokeObjectURL(u), 30_000));
  }
}

/** Decrypts a file for viewing. Shared between callers; call `release` when the view goes away. */
export function openPreview(
  file: DFile,
  onProgress?: (done: number) => void,
): { promise: Promise<string>; release: () => void } {
  let e = full.get(file.id);
  if (e) {
    full.delete(file.id); // refresh LRU position
    full.set(file.id, e);
  } else {
    const ctrl = new AbortController();
    const entry: Entry = {
      ctrl,
      subs: new Set(),
      refs: 0,
      settled: false,
      promise: Promise.resolve(''),
    };
    entry.promise = readBlob(file, (d) => entry.subs.forEach((s) => s(d)), ctrl.signal).then(
      (b) => {
        entry.settled = true;
        return URL.createObjectURL(b);
      },
    );
    entry.promise.catch(() => full.get(file.id) === entry && full.delete(file.id));
    full.set(file.id, entry);
    e = entry;
    evict();
  }
  const entry = e;
  entry.refs++;
  if (onProgress) entry.subs.add(onProgress);
  return {
    promise: entry.promise,
    release: () => {
      if (onProgress) entry.subs.delete(onProgress);
      if (--entry.refs === 0 && !entry.settled) {
        entry.ctrl.abort();
        if (full.get(file.id) === entry) full.delete(file.id);
      }
    },
  };
}

/** Warm the cache for a neighbouring image; never cancelled, small files only. */
export function prefetch(file: DFile) {
  if (file.kind === 'image' && file.sizePlain <= THUMB_MAX_BYTES) {
    const { promise } = openPreview(file);
    promise.catch(() => undefined);
  }
}

// ---- thumbnails -----------------------------------------------------------------------------
// Order of preference for each tile: memory, the encrypted IndexedDB cache, the server (one batch
// request for everything on screen) and, for old images that have none yet, generate one from the
// original once and upload it so every device benefits.

const thumbs = new Map<string, string | null>(); // file id -> object URL, or null = none possible
const subs = new Map<string, Set<(u: string | null) => void>>();
const files = new Map<string, DFile>();
let batch = new Set<string>();
let batchTimer: ReturnType<typeof setTimeout> | undefined;
let backfill: DFile[] = [];
let backfilling = 0;
const MAX_PARALLEL = 2;

function settle(id: string, url: string | null) {
  thumbs.set(id, url);
  const set = subs.get(id);
  subs.delete(id);
  files.delete(id);
  set?.forEach((cb) => cb(url));
}

async function show(id: string, sealed: string): Promise<void> {
  try {
    const blob = await openThumb(requireKeys().meta, sealed, id);
    settle(id, URL.createObjectURL(blob));
  } catch {
    settle(id, null);
  }
}

async function flush() {
  const ids = [...batch].filter((id) => subs.has(id));
  batch = new Set();
  if (ids.length === 0) return;
  try {
    const cached = await cache.getThumbs(ids);
    await Promise.all(Object.entries(cached).map(([id, d]) => show(id, d)));
    let missing = ids.filter((id) => !(id in cached));
    for (let i = 0; i < missing.length; i += THUMBS_PER_REQUEST) {
      const chunk = missing.slice(i, i + THUMBS_PER_REQUEST);
      const got = (await api.getThumbs(chunk)).thumbs;
      await cache.putThumbs(got);
      await Promise.all(Object.entries(got).map(([id, d]) => show(id, d)));
    }
    missing = missing.filter((id) => subs.has(id));
    for (const id of missing) {
      const f = files.get(id);
      if (f && f.kind === 'image' && f.sizePlain <= THUMB_MAX_BYTES) backfill.push(f);
      else settle(id, null);
    }
    pumpBackfill();
  } catch {
    for (const id of ids) if (subs.has(id)) settle(id, null);
  }
}

function pumpBackfill() {
  while (backfilling < MAX_PARALLEL && backfill.length > 0) {
    const file = backfill.shift()!;
    if (!subs.has(file.id)) continue; // scrolled away, try again next time it is shown
    backfilling++;
    void (async () => {
      try {
        const thumb = await imageThumb(await readBlob(file), file.name);
        if (!thumb) return settle(file.id, null);
        const sealed = await sealThumb(requireKeys().meta, thumb, file.id);
        await cache.putThumbs({ [file.id]: sealed });
        await show(file.id, sealed);
        await api.putThumb(file.id, sealed).catch(() => undefined);
      } catch {
        settle(file.id, null); // unsupported format or a failed download: the icon is shown
      }
    })().finally(() => {
      backfilling--;
      pumpBackfill();
    });
  }
}

export function requestThumb(file: DFile, cb: (url: string | null) => void): () => void {
  if (thumbs.has(file.id)) {
    cb(thumbs.get(file.id)!);
    return () => undefined;
  }
  let set = subs.get(file.id);
  if (!set) {
    set = new Set();
    subs.set(file.id, set);
    files.set(file.id, file);
    batch.add(file.id);
    clearTimeout(batchTimer);
    batchTimer = setTimeout(() => void flush(), 40);
  }
  set.add(cb);
  const mine = set;
  return () => {
    mine.delete(cb);
    if (mine.size === 0 && subs.get(file.id) === mine) {
      subs.delete(file.id);
      files.delete(file.id);
      batch.delete(file.id);
    }
  };
}

onLock(() => {
  for (const u of thumbs.values()) if (u) URL.revokeObjectURL(u);
  thumbs.clear();
  for (const [, e] of full) {
    e.ctrl.abort();
    void e.promise.then((u) => URL.revokeObjectURL(u)).catch(() => undefined);
  }
  full.clear();
  subs.clear();
  files.clear();
  batch = new Set();
  backfill = [];
});
