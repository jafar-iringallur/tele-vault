import type { DFile } from './drive/store';
import { ChunkReader, MemorySink, downloadFile } from './pipeline/download';
import { onLock, requireKeys } from './session';
import { getStorage } from './telegram/storage';

const THUMB_MAX_BYTES = 15_000_000;
export const PREVIEW_MAX_BYTES = 200_000_000;
const THUMB_EDGE = 480;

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

async function readBlob(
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
  return sink.blob(mimeOf(file));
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

const thumbs = new Map<string, string | null>();
const subs = new Map<string, Set<(u: string | null) => void>>();
let queue: DFile[] = [];
let running = 0;
const MAX_PARALLEL = 2;

async function makeThumb(file: DFile): Promise<string | null> {
  if (file.kind !== 'image' || file.sizePlain > THUMB_MAX_BYTES) return null;
  try {
    const blob = await readBlob(file);
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, THUMB_EDGE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.82));
    return out ? URL.createObjectURL(out) : null;
  } catch {
    return null; // unsupported format or a failed download: the icon is shown instead
  }
}

function pump() {
  while (running < MAX_PARALLEL && queue.length > 0) {
    const file = queue.shift()!;
    running++;
    void makeThumb(file)
      .then((url) => {
        thumbs.set(file.id, url);
        subs.get(file.id)?.forEach((cb) => cb(url));
        subs.delete(file.id);
      })
      .finally(() => {
        running--;
        pump();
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
    queue.push(file);
    pump();
  }
  set.add(cb);
  const mine = set;
  return () => {
    mine.delete(cb);
    if (mine.size === 0) {
      queue = queue.filter((f) => f.id !== file.id);
      if (subs.get(file.id) === mine) subs.delete(file.id);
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
  queue = [];
});
