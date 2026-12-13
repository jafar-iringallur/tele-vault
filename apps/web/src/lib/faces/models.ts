import { api } from '../api/client';
import { MODEL_FILES } from './engine';

/** SHA-256 of the exact files the app was tested with. A mismatch means a bad or changed download. */
const SHA256: Record<string, string> = {
  [MODEL_FILES.detector]: 'e047647409403d52696035ecd445792173e50d7fbdcccac97b958a585db9aa3d',
  [MODEL_FILES.embedder]: '0763fc33f54e138476194da95987e133b3e976075a6b1d3e1b2caedb251b1a36',
};
const SIZE: Record<string, number> = {
  [MODEL_FILES.detector]: 32_355_091,
  [MODEL_FILES.embedder]: 5_278_803,
};
export const MODEL_TOTAL_BYTES = Object.values(SIZE).reduce((a, b) => a + b, 0);

const CACHE = 'tv-face-models-v1';

const hex = (b: ArrayBuffer) =>
  [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

async function one(name: string, onBytes: (n: number) => void, signal?: AbortSignal) {
  const store = typeof caches !== 'undefined' ? await caches.open(CACHE) : null;
  const key = new Request(`https://models.invalid/${name}`);
  const hit = await store?.match(key);
  if (hit) {
    const buf = await hit.arrayBuffer();
    if (hex(await crypto.subtle.digest('SHA-256', buf)) === SHA256[name]) {
      onBytes(buf.byteLength);
      return buf;
    }
    await store!.delete(key);
  }
  const res = await api.faceModel(name, signal);
  const reader = res.body!.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onBytes(value.length);
  }
  const buf = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) {
    buf.set(c, o);
    o += c.length;
  }
  if (hex(await crypto.subtle.digest('SHA-256', buf)) !== SHA256[name])
    throw new Error('The face model download is corrupt. Try again later.');
  await store?.put(key, new Response(buf.slice().buffer));
  return buf.buffer;
}

/** Downloads (once; then from the device cache) and verifies both models. */
export async function loadModels(onProgress?: (fraction: number) => void, signal?: AbortSignal) {
  let done = 0;
  const bump = (n: number) => {
    done += n;
    onProgress?.(Math.min(1, done / MODEL_TOTAL_BYTES));
  };
  const detector = await one(MODEL_FILES.detector, bump, signal);
  const embedder = await one(MODEL_FILES.embedder, bump, signal);
  return { detector, embedder };
}

export async function forgetModels(): Promise<void> {
  if (typeof caches !== 'undefined') await caches.delete(CACHE);
}
