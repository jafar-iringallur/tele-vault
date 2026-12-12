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
import { ApiHttpError, api, getApiToken, setApiToken } from './api/client';
import {
  REMEMBER_MS,
  clearDeviceSession,
  loadDeviceSession,
  rememberPreference,
  saveDeviceSession,
  setRememberPreference,
  touchDeviceSession,
} from './deviceSession';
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
  /** Keep this device unlocked across refreshes (see deviceSession.ts). */
  remember: boolean;
  setRemember: (on: boolean) => void;
  unlock: (password: string, remember?: boolean) => Promise<void>;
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

/** Re-checks the master password without touching the session (folder locks ask for it). */
export async function verifyPassword(password: string): Promise<boolean> {
  const p = await api.params();
  if (!p.initialized) throw new Error('No vault yet.');
  const pdk = await deriveInWorker(password, fromB64u(p.kdfSalt), p.kdfParams as KdfParams);
  const k = await api.keys();
  try {
    await unwrapMasterKeyWithPassword(pdk, fromB64u(k.mkWrappedPdk));
    return true;
  } catch (e) {
    if (e instanceof CryptoError) return false;
    throw e;
  }
}

export const useSession = create<SessionState>((set) => ({
  phase: 'boot',
  keys: null,
  lastActivity: Date.now(),
  autoLockMinutes: rememberPreference() ? REMEMBER_MS / 60_000 : 15,
  remember: rememberPreference(),

  setRemember(on) {
    setRememberPreference(on);
    set({ remember: on, autoLockMinutes: on ? REMEMBER_MS / 60_000 : 15 });
    const { keys, phase } = useSession.getState();
    if (!on) void clearDeviceSession();
    else if (phase === 'unlocked' && keys && getApiToken())
      void saveDeviceSession(keys.mk, getApiToken()!);
  },

  async boot() {
    try {
      const p = await api.params();
      if (!p.initialized) return set({ phase: 'uninitialized' });
      // Resume a remembered session (refresh, reopened PWA) without the password.
      const saved = rememberPreference() ? await loadDeviceSession() : null;
      if (saved) {
        setApiToken(saved.token);
        try {
          await api.keys(); // proves the token is still accepted by the server
          return set({
            phase: 'unlocked',
            keys: await keysFrom(saved.mk),
            lastActivity: Date.now(),
          });
        } catch (e) {
          setApiToken(null);
          if (e instanceof ApiHttpError && e.status === 401) await clearDeviceSession();
          else return set({ phase: 'offline' });
        }
      }
      set({ phase: 'locked' });
    } catch {
      set({ phase: 'offline' });
    }
  },

  async unlock(password, remember = rememberPreference()) {
    const p = await api.params();
    if (!p.initialized) throw new Error('No vault yet.');
    const pdk = await deriveInWorker(password, fromB64u(p.kdfSalt), p.kdfParams as KdfParams);
    setApiToken(toB64u(await deriveAuthToken(pdk)));
    try {
      const k = await api.keys();
      const mk = await unwrapMasterKeyWithPassword(pdk, fromB64u(k.mkWrappedPdk));
      setRememberPreference(remember);
      set({
        phase: 'unlocked',
        keys: await keysFrom(mk),
        lastActivity: Date.now(),
        remember,
        autoLockMinutes: remember ? REMEMBER_MS / 60_000 : 15,
      });
      if (remember) await saveDeviceSession(mk, getApiToken()!);
      else await clearDeviceSession();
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
    if (rememberPreference()) await saveDeviceSession(v.mk, toB64u(v.authToken));
  },

  lock() {
    setApiToken(null);
    void clearDeviceSession();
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
    if (useSession.getState().phase === 'unlocked') {
      useSession.getState().touch();
      void touchDeviceSession();
    }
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
