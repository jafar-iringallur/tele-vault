import type { DFile } from './drive/store';
import { ChunkReader, readPlainRange } from './pipeline/download';
import { onLock, requireKeys } from './session';
import { getStorage } from './telegram/storage';

/**
 * Page side of video/audio streaming (see public/stream-sw.js). A file is "registered" while a
 * player is showing it; the service worker then asks us for byte ranges of /_stream/<id>, and we
 * answer with decrypted bytes read chunk by chunk. Nothing is cached outside memory.
 */
interface Source {
  size: number;
  mime: string;
  kind: string;
  reader: Promise<ChunkReader>;
}
const sources = new Map<string, Source>();
const SLICE = 4 * 1024 * 1024;

interface RangeRequest {
  type: 'tv-range';
  id: string;
  start: number | null;
  end: number | null;
  suffix: number | null;
  max: number;
}

/** True when the page is controlled by a service worker that can serve /_stream/. */
export const streamingAvailable = (): boolean =>
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator &&
  navigator.serviceWorker.controller !== null &&
  import.meta.env.PROD;

/** Stream a vault file (needs the vault unlocked). */
export function registerStream(file: DFile): { url: string; release: () => void } {
  const { mk } = requireKeys();
  return registerReader(
    file.id,
    { size: file.sizePlain, mime: file.mime, kind: file.kind },
    getStorage().then((s) => ChunkReader.open(s, mk, file)),
  );
}

/** Stream anything with a reader, such as a file opened from a share link. */
export function registerReader(
  id: string,
  meta: { size: number; mime: string; kind: string },
  reader: Promise<ChunkReader>,
): { url: string; release: () => void } {
  if (!sources.has(id)) {
    reader.catch(() => undefined);
    sources.set(id, { ...meta, reader });
  }
  return { url: `/_stream/${encodeURIComponent(id)}`, release: () => void sources.delete(id) };
}

export const MIME_FALLBACK: Record<string, string> = { video: 'video/mp4', audio: 'audio/mpeg' };

async function answer(req: RangeRequest, port: MessagePort) {
  const src = sources.get(req.id);
  if (!src) return port.postMessage({ ok: false, status: 404 });
  try {
    const reader = await src.reader;
    const total = src.size;
    let start = req.start ?? 0;
    let end: number;
    if (req.suffix !== null) {
      start = Math.max(0, total - req.suffix);
      end = total - 1;
    } else end = req.end ?? total - 1;
    end = Math.min(end, total - 1, start + Math.min(req.max || SLICE, SLICE) - 1);
    if (total === 0 || start >= total)
      return port.postMessage({ ok: true, data: new ArrayBuffer(0), start, end, total, mime: '' });
    const data = await readPlainRange(reader, start, end + 1);
    // Warm the next stored part (~20 MB) so playback doesn't stall at part boundaries.
    if (end + 1 < total) void readPlainRange(reader, end + 1, end + 2).catch(() => undefined);
    const mime =
      src.mime && src.mime !== 'application/octet-stream'
        ? src.mime
        : (MIME_FALLBACK[src.kind] ?? '');
    const buf = data.buffer.slice(
      data.byteOffset,
      data.byteOffset + data.byteLength,
    ) as ArrayBuffer;
    port.postMessage({ ok: true, data: buf, start, end, total, mime }, [buf]);
  } catch {
    port.postMessage({ ok: false, status: 502 });
  }
}

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (e: MessageEvent) => {
    const d = e.data as RangeRequest | undefined;
    if (d?.type === 'tv-range' && e.ports[0]) void answer(d, e.ports[0]);
  });
}

onLock(() => sources.clear());
