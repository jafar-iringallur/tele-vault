import {
  CryptoError,
  deriveAuthToken,
  deriveMacKey,
  deriveMetaKey,
  fromB64u,
  toB64u,
  unwrapMasterKeyWithPassword,
  type KdfParams,
  type Secret,
  type VaultSetupMaterial,
} from '@televault/shared';
import { create } from 'zustand';
import { resetStorage } from './telegram/storage';
import { ApiHttpError, api, setApiToken } from './api/client';
import { deriveInWorker } from './crypto/kdf';

export interface Keys {
  mk: Secret;
  meta: CryptoKey;
  mac: CryptoKey;
}

type Phase = 'boot' | 'offline' | 'uninitialized' | 'locked' | 'unlocked';

interface SessionState {
  phase: Phase;
  keys: Keys | null;
  lastActivity: number;
  autoLockMinutes: number;
  boot: () => Promise<void>;
  unlock: (password: string) => Promise<void>;
  /** After the setup wizard created the vault: go straight to unlocked with the fresh keys. */
  adoptNewVault: (v: VaultSetupMaterial) => Promise<void>;
  lock: () => void;
  touch: () => void;
}

const WRONG = 'Wrong password.'; // never reveal which part failed

async function keysFrom(mk: Secret): Promise<Keys> {
  return { mk, meta: await deriveMetaKey(mk), mac: await deriveMacKey(mk) };
}

/** Hooks other modules register to clear their in-memory decrypted state on lock. */
const lockListeners = new Set<() => void>();
export const onLock = (fn: () => void) => {
  lockListeners.add(fn);
  return () => void lockListeners.delete(fn);
};

export const useSession = create<SessionState>((set) => ({
  phase: 'boot',
  keys: null,
  lastActivity: Date.now(),
  autoLockMinutes: 15,

  async boot() {
    try {
      const p = await api.params();
      set({ phase: p.initialized ? 'locked' : 'uninitialized' });
    } catch {
      set({ phase: 'offline' });
    }
  },

  async unlock(password) {
    const p = await api.params();
    if (!p.initialized) throw new Error('No vault yet.');
    const pdk = await deriveInWorker(password, fromB64u(p.kdfSalt), p.kdfParams as KdfParams);
    setApiToken(toB64u(await deriveAuthToken(pdk)));
    try {
      const k = await api.keys();
      const mk = await unwrapMasterKeyWithPassword(pdk, fromB64u(k.mkWrappedPdk));
      set({
        phase: 'unlocked',
        keys: await keysFrom(mk),
        lastActivity: Date.now(),
      });
    } catch (e) {
      setApiToken(null);
      if (e instanceof CryptoError || (e instanceof ApiHttpError && e.status === 401)) {
        throw new Error(WRONG);
      }
      if (e instanceof ApiHttpError && e.status === 429) {
        throw new Error('Too many attempts. Try again in a few minutes.');
      }
      throw e;
    }
  },

  async adoptNewVault(v) {
    setApiToken(toB64u(v.authToken));
    set({ phase: 'unlocked', keys: await keysFrom(v.mk), lastActivity: Date.now() });
  },

  lock() {
    setApiToken(null);
    set({ phase: 'locked', keys: null });
    resetStorage();
    lockListeners.forEach((fn) => fn());
  },

  touch() {
    set({ lastActivity: Date.now() });
  },
}));

/** Auto-lock after inactivity. Call once at startup. */
export function startAutoLock(): void {
  const bump = () => {
    if (useSession.getState().phase === 'unlocked') useSession.getState().touch();
  };
  for (const ev of ['pointerdown', 'keydown', 'touchstart'])
    window.addEventListener(ev, bump, { passive: true });
  setInterval(() => {
    const s = useSession.getState();
    if (s.phase === 'unlocked' && Date.now() - s.lastActivity > s.autoLockMinutes * 60_000)
      s.lock();
  }, 15_000);
}

export const requireKeys = (): Keys => {
  const k = useSession.getState().keys;
  if (!k) throw new Error('Vault is locked.');
  return k;
};
