import type { KdfParams, Secret, VaultSetupMaterial } from '@televault/shared';

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { ok: (v: unknown) => void; err: (e: Error) => void }>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./kdf.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (
      e: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>,
    ) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.ok) p.ok(e.data.result);
      else p.err(new Error(e.data.error));
    };
  }
  return worker;
}

function call<T>(msg: Record<string, unknown>): Promise<T> {
  return new Promise<T>((ok, err) => {
    const id = ++seq;
    pending.set(id, { ok: ok as (v: unknown) => void, err });
    getWorker().postMessage({ id, ...msg });
  });
}

export const deriveInWorker = (password: string, salt: Uint8Array, params: KdfParams) =>
  call<Secret>({ op: 'derive', password, salt, params });

export const createVaultInWorker = (password: string, params?: KdfParams) =>
  call<VaultSetupMaterial>({ op: 'createVault', password, params });
