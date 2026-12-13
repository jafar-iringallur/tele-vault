import mjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { loadModels } from './models';
import type { FaceIndex } from './types';
import type { FromWorker, ToWorker } from './worker';

/** Runs the models in a Web Worker so scanning never freezes the app. Created on first use. */
export class FaceRunner {
  private worker: Worker | null = null;
  private pending = new Map<number, { ok: (i: FaceIndex) => void; fail: (e: Error) => void }>();
  private seq = 0;
  private ready: Promise<void> | null = null;

  start(onProgress?: (f: number) => void, signal?: AbortSignal): Promise<void> {
    this.ready ??= (async () => {
      const models = await loadModels(onProgress, signal);
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.worker = worker;
      await new Promise<void>((resolve, reject) => {
        worker.onmessage = (e: MessageEvent<FromWorker>) => {
          const m = e.data;
          if (m.t === 'ready') {
            worker.onmessage = (ev: MessageEvent<FromWorker>) => this.onMessage(ev.data);
            resolve();
          } else if (m.t === 'fail') reject(new Error(m.message));
        };
        worker.onerror = (e) => reject(new Error(e.message || 'Face worker failed to start.'));
        const init: ToWorker = {
          t: 'init',
          detector: models.detector,
          embedder: models.embedder,
          mjs: new URL(mjsUrl, location.href).href,
          wasm: new URL(wasmUrl, location.href).href,
        };
        worker.postMessage(init, [models.detector, models.embedder]);
      });
    })().catch((e) => {
      this.ready = null;
      this.worker?.terminate();
      this.worker = null;
      throw e;
    });
    return this.ready;
  }

  private onMessage(m: FromWorker) {
    if (m.t === 'done') {
      this.pending.get(m.id)?.ok(m.index);
      this.pending.delete(m.id);
    } else if (m.t === 'fail' && m.id !== undefined) {
      this.pending.get(m.id)?.fail(new Error(m.message));
      this.pending.delete(m.id);
    }
  }

  index(fileId: string, blob: Blob): Promise<FaceIndex> {
    return new Promise((ok, fail) => {
      const id = ++this.seq;
      this.pending.set(id, { ok, fail });
      this.worker!.postMessage({ t: 'index', id, fileId, blob } satisfies ToWorker);
    });
  }

  stop() {
    this.worker?.terminate();
    this.worker = null;
    this.ready = null;
    for (const p of this.pending.values()) p.fail(new Error('stopped'));
    this.pending.clear();
  }
}
