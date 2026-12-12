/// <reference lib="webworker" />
// Argon2id is CPU-heavy (about 1 s at 64 MiB), so it runs here and the UI never freezes.
// CryptoKey objects (non-extractable) can be posted back to the page directly.
import { createVault, derivePasswordSecret, type KdfParams } from '@televault/shared';

type Req =
  | { id: number; op: 'derive'; password: string; salt: Uint8Array; params: KdfParams }
  | { id: number; op: 'createVault'; password: string; params?: KdfParams };

self.onmessage = async (e: MessageEvent<Req>) => {
  const m = e.data;
  try {
    const result =
      m.op === 'derive'
        ? await derivePasswordSecret(m.password, m.salt, m.params)
        : await createVault(m.password, m.params);
    self.postMessage({ id: m.id, ok: true, result });
  } catch (err) {
    self.postMessage({ id: m.id, ok: false, error: err instanceof Error ? err.message : 'failed' });
  }
};
