import { App } from '@capacitor/app';
import { registerPlugin } from '@capacitor/core';
import { create } from 'zustand';
import { isNativeApp } from './env';
import { relockFolders } from './folderLock';

interface Native {
  status(): Promise<{ available: boolean }>;
  authenticate(o: {
    title: string;
    subtitle?: string;
  }): Promise<{ ok: boolean; cancelled?: boolean; error?: string }>;
  secure(o: { on: boolean }): Promise<void>;
}
const native = isNativeApp ? registerPlugin<Native>('AppLock') : null;

const KEY = 'tv-applock';
const GRACE = 'tv-applock-grace';
export const GRACE_CHOICES: { ms: number; label: string }[] = [
  { ms: 0, label: 'Right away' },
  { ms: 60_000, label: 'After 1 minute' },
  { ms: 300_000, label: 'After 5 minutes' },
];

interface LockState {
  enabled: boolean;
  graceMs: number;
  locked: boolean;
  busy: boolean;
  error: string;
}

const enabled0 = !!native && localStorage.getItem(KEY) === '1';
export const useAppLock = create<LockState>(() => ({
  enabled: enabled0,
  graceMs: Number(localStorage.getItem(GRACE) ?? 60_000),
  locked: enabled0, // a fresh start always asks
  busy: false,
  error: '',
}));

export const appLockSupported = native !== null;

export async function appLockAvailable(): Promise<boolean> {
  if (!native) return false;
  try {
    return (await native.status()).available;
  } catch {
    return false;
  }
}

async function ask(
  title: string,
  subtitle?: string,
): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> {
  if (!native) return { ok: true };
  useAppLock.setState({ busy: true });
  try {
    return await native.authenticate({ title, subtitle });
  } catch {
    return { ok: false, error: 'Could not open the unlock prompt.' };
  } finally {
    useAppLock.setState({ busy: false });
  }
}

/** Shows the phone's fingerprint / screen-lock prompt and opens the app when it is accepted. */
export async function unlockApp(): Promise<void> {
  if (useAppLock.getState().busy) return;
  const r = await ask('Unlock TeleVault');
  if (r.ok) {
    hiddenAt = 0;
    useAppLock.setState({ locked: false, error: '' });
  } else useAppLock.setState({ error: r.cancelled ? '' : (r.error ?? 'Not unlocked.') });
}

/** Turning the lock on or off needs the phone's lock once, so nobody else can change it. */
export async function setAppLock(on: boolean): Promise<string> {
  if (!native) return '';
  if (on && !(await appLockAvailable()))
    return 'Set a screen lock (PIN, pattern, password or fingerprint) in your phone settings first.';
  const r = await ask(on ? 'Turn on app lock' : 'Turn off app lock');
  if (!r.ok) return r.cancelled ? '' : (r.error ?? 'Not confirmed.');
  localStorage.setItem(KEY, on ? '1' : '0');
  useAppLock.setState({ enabled: on, locked: false });
  void native.secure({ on }).catch(() => undefined);
  return '';
}

export function setGrace(ms: number) {
  localStorage.setItem(GRACE, String(ms));
  useAppLock.setState({ graceMs: ms });
}

let hiddenAt = 0;
function lockNow() {
  useAppLock.setState({ locked: true, error: '' });
  relockFolders();
}

/** Call once at startup (Android app only). */
export function startAppLock(): () => void {
  if (!native) return () => undefined;
  if (useAppLock.getState().enabled) void native.secure({ on: true }).catch(() => undefined);
  const h = App.addListener('appStateChange', ({ isActive }) => {
    const st = useAppLock.getState();
    if (!st.enabled || st.busy) return; // the phone's own prompt also pauses the app briefly
    if (!isActive) {
      if (!st.locked && hiddenAt === 0) hiddenAt = Date.now();
      if (st.graceMs === 0) lockNow();
    } else if (hiddenAt > 0) {
      if (Date.now() - hiddenAt >= st.graceMs) lockNow();
      hiddenAt = 0;
    }
  });
  return () => void h.then((x) => x.remove());
}
