import type { Secret } from '@televault/shared';
import { openDB } from 'idb';

/**
 * "Keep me unlocked on this device": lets a page refresh (or reopening the installed app) resume
 * without typing the master password again.
 *
 * What is stored: the master key as two NON-EXTRACTABLE CryptoKey objects (the browser keeps them
 * in IndexedDB as opaque handles; script can use them but can never read the key bytes) and the
 * API token, encrypted with that key. The password, the recovery key and the raw key bytes are
 * never stored. Locking the vault, signing out, switching the option off or letting the window
 * below expire deletes the record.
 */
const DB = 'televault-session';
const KEY = 'current';
/** How long a device stays unlocked without being used. */
export const REMEMBER_DAYS = 7;
export const REMEMBER_MS = REMEMBER_DAYS * 86_400_000;
const PREF = 'tv-remember';

interface Record {
  mk: Secret;
  iv: Uint8Array;
  token: Uint8Array;
  lastActive: number;
}

const db = () => openDB(DB, 1, { upgrade: (d) => void d.createObjectStore('kv') });

/** The user's choice. On by default; it is a personal-device convenience. */
export const rememberPreference = (): boolean => localStorage.getItem(PREF) !== '0';
export const setRememberPreference = (on: boolean): void =>
  localStorage.setItem(PREF, on ? '1' : '0');

const enc = new TextEncoder();
const dec = new TextDecoder();

export async function saveDeviceSession(mk: Secret, token: string): Promise<void> {
  try {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(
      await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, mk.aes, enc.encode(token)),
    );
    const rec: Record = { mk, iv, token: ct, lastActive: Date.now() };
    await (await db()).put('kv', rec, KEY);
  } catch {
    // Persistence is a convenience; failing (private mode, storage blocked) must not break unlock.
  }
}

export async function loadDeviceSession(): Promise<{ mk: Secret; token: string } | null> {
  try {
    const rec = (await (await db()).get('kv', KEY)) as Record | undefined;
    if (!rec) return null;
    if (Date.now() - rec.lastActive > REMEMBER_MS) {
      await clearDeviceSession();
      return null;
    }
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: rec.iv as BufferSource },
      rec.mk.aes,
      rec.token as BufferSource,
    );
    return { mk: rec.mk, token: dec.decode(pt) };
  } catch {
    await clearDeviceSession();
    return null;
  }
}

/** Slides the expiry window forward. Cheap: call it as often as you like. */
let lastTouch = 0;
export async function touchDeviceSession(): Promise<void> {
  if (Date.now() - lastTouch < 60_000) return;
  lastTouch = Date.now();
  try {
    const d = await db();
    const rec = (await d.get('kv', KEY)) as Record | undefined;
    if (rec) await d.put('kv', { ...rec, lastActive: Date.now() }, KEY);
  } catch {
    /* ignore */
  }
}

export async function clearDeviceSession(): Promise<void> {
  try {
    await (await db()).delete('kv', KEY);
  } catch {
    /* ignore */
  }
}
