import { useSyncExternalStore } from 'react';

/**
 * "Add to Home Screen" support. Chromium browsers (Android) fire `beforeinstallprompt`, which we
 * keep and replay from our own sheet. iOS Safari has no such API, so we show the manual steps.
 */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const SEEN = 'tv-install-seen';
let deferred: InstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const standalone = (): boolean =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

export const isIos = (): boolean =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    emit();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    deferred = null;
    emit();
  });
}

export type InstallMode = 'native' | 'ios' | null;

/** How this device can install the app right now (null: already installed or not possible). */
export function installMode(): InstallMode {
  if (installed || standalone()) return null;
  if (deferred) return 'native';
  if (isIos()) return 'ios';
  return null;
}

export const useInstallMode = (): InstallMode =>
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    () => installMode(),
  );

export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false;
  await deferred.prompt();
  const { outcome } = await deferred.userChoice;
  deferred = null;
  emit();
  return outcome === 'accepted';
}

/** The sheet appears on its own only once per device; Settings can always reopen it. */
export const installSheetSeen = (): boolean => localStorage.getItem(SEEN) === '1';
export const markInstallSheetSeen = (): void => localStorage.setItem(SEEN, '1');
