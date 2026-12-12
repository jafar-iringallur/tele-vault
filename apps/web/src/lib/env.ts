import { Capacitor } from '@capacitor/core';

const env = import.meta.env as Record<string, string | undefined>;

/**
 * True inside the Android app: the Capacitor shell, or the hidden page the background worker
 * runs (which has no Capacitor bridge but is given `window.TVBackground` instead).
 */
export const isNativeApp: boolean =
  Capacitor.isNativePlatform() || (typeof window !== 'undefined' && 'TVBackground' in window);

const SERVER_KEY = 'tv-server';

/** Normalises what a person types: adds https://, drops the path and trailing slash. */
export function normaliseServer(input: string): string | null {
  let v = input.trim();
  if (!v) return null;
  if (!/^https?:\/\//i.test(v)) v = `https://${v}`;
  try {
    const u = new URL(v);
    if (!u.hostname.includes('.') && u.hostname !== 'localhost') return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** The TeleVault server the app talks to (empty = this origin, as in the browser). */
export function apiBase(): string {
  if (isNativeApp) return localStorage.getItem(SERVER_KEY) ?? '';
  return env.VITE_API_URL ?? '';
}

export const hasServer = (): boolean => !isNativeApp || !!localStorage.getItem(SERVER_KEY);
export const saveServer = (origin: string) => localStorage.setItem(SERVER_KEY, origin);
export const clearServer = () => localStorage.removeItem(SERVER_KEY);

/** Origin used when building links to give out: the server, never the app's own address. */
export const publicOrigin = (): string => (isNativeApp ? apiBase() : location.origin);

/** Always the newest release: GitHub redirects `latest` to the most recent one. */
export const ANDROID_APK_URL =
  (import.meta.env.VITE_ANDROID_APK_URL as string | undefined) ??
  'https://github.com/jafar-iringallur/tele-vault/releases/latest/download/TeleVault.apk';
