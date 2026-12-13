/// <reference lib="webworker" />
import * as ort from 'onnxruntime-web/wasm';
import { createEngine, MAX_EDGE, type FaceEngine } from './engine';
import type { FaceIndex } from './types';

export type ToWorker =
  | { t: 'init'; detector: ArrayBuffer; embedder: ArrayBuffer; mjs: string; wasm: string }
  | { t: 'index'; id: number; fileId: string; blob: Blob };
export type FromWorker =
  | { t: 'ready' }
  | { t: 'done'; id: number; index: FaceIndex }
  | { t: 'fail'; id?: number; message: string };

let engine: FaceEngine | null = null;

async function decode(blob: Blob) {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgb[j] = rgba[i]!;
    rgb[j + 1] = rgba[i + 1]!;
    rgb[j + 2] = rgba[i + 2]!;
  }
  return { width: w, height: h, data: rgb };
}

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  try {
    if (m.t === 'init') {
      ort.env.wasm.numThreads = 1; // no cross-origin isolation, so no shared memory threads
      ort.env.wasm.wasmPaths = { mjs: m.mjs, wasm: m.wasm };
      engine = await createEngine(ort, {
        detector: new Uint8Array(m.detector),
        embedder: new Uint8Array(m.embedder),
      });
      self.postMessage({ t: 'ready' } satisfies FromWorker);
    } else if (engine) {
      const img = await decode(m.blob);
      const index = await engine.index(m.fileId, img);
      self.postMessage({ t: 'done', id: m.id, index } satisfies FromWorker);
    }
  } catch (err) {
    self.postMessage({
      t: 'fail',
      id: m.t === 'index' ? m.id : undefined,
      message: err instanceof Error ? err.message : String(err),
    } satisfies FromWorker);
  }
};
