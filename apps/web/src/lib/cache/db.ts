import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { FileDto, FolderDto } from '../api/types';

/**
 * Encrypted mirror of D1 rows (names stay encrypted at rest here) plus device-local state.
 * Nothing in this database is readable without the master key.
 */
interface VaultDb extends DBSchema {
  kv: { key: string; value: unknown };
  folders: { key: string; value: FolderDto };
  files: { key: string; value: FileDto };
  /** File rows whose Telegram upload finished but whose POST /v1/files has not succeeded yet. */
  pending: { key: string; value: Record<string, unknown> };
  /** Encrypted thumbnails (as stored on the server); decrypted only when shown. */
  thumbs: { key: string; value: { id: string; data: string; at: number } };
  /** Sealed face rows (index per photo, named people). `dirty` = not yet uploaded. */
  faces: { key: string; value: FaceRowRec };
}

export interface FaceRowRec {
  id: string;
  kind: 'index' | 'person';
  data: string;
  deleted: boolean;
  dirty: 0 | 1;
}

const THUMB_CACHE_MAX = 4000;

let dbp: Promise<IDBPDatabase<VaultDb>> | null = null;

function db() {
  dbp ??= openDB<VaultDb>('televault', 3, {
    upgrade(d, oldVersion) {
      if (oldVersion < 1) {
        d.createObjectStore('kv');
        d.createObjectStore('folders', { keyPath: 'id' });
        d.createObjectStore('files', { keyPath: 'id' });
        d.createObjectStore('pending', { keyPath: 'id' });
      }
      if (oldVersion < 2) d.createObjectStore('thumbs', { keyPath: 'id' });
      if (oldVersion < 3) d.createObjectStore('faces', { keyPath: 'id' });
    },
  });
  return dbp;
}

export const cache = {
  async getRev(): Promise<number> {
    return ((await (await db()).get('kv', 'rev')) as number | undefined) ?? 0;
  },
  async applyRows(folders: FolderDto[], files: FileDto[], rev: number): Promise<void> {
    const d = await db();
    const tx = d.transaction(['folders', 'files', 'kv'], 'readwrite');
    for (const f of folders) {
      if (f.deleted) void tx.objectStore('folders').delete(f.id);
      else void tx.objectStore('folders').put(f);
    }
    for (const f of files) {
      if (f.deleted) void tx.objectStore('files').delete(f.id);
      else void tx.objectStore('files').put(f);
    }
    void tx.objectStore('kv').put(rev, 'rev');
    await tx.done;
  },
  async all(): Promise<{ folders: FolderDto[]; files: FileDto[] }> {
    const d = await db();
    return { folders: await d.getAll('folders'), files: await d.getAll('files') };
  },
  async addPending(row: Record<string, unknown>): Promise<void> {
    await (await db()).put('pending', row);
  },
  async listPending(): Promise<Record<string, unknown>[]> {
    return (await db()).getAll('pending');
  },
  async removePending(id: string): Promise<void> {
    await (await db()).delete('pending', id);
  },
  async getThumbs(ids: string[]): Promise<Record<string, string>> {
    const d = await db();
    const out: Record<string, string> = {};
    await Promise.all(
      ids.map(async (id) => {
        const r = await d.get('thumbs', id);
        if (r) out[id] = r.data;
      }),
    );
    return out;
  },
  async putThumbs(items: Record<string, string>): Promise<void> {
    const d = await db();
    const tx = d.transaction('thumbs', 'readwrite');
    const at = Date.now();
    for (const [id, data] of Object.entries(items)) void tx.store.put({ id, data, at });
    await tx.done;
    // Keep the cache bounded (about 100 MB): drop the oldest beyond a few thousand thumbnails.
    const count = await d.count('thumbs');
    if (count > THUMB_CACHE_MAX) {
      const all = await d.getAll('thumbs');
      all.sort((a, b) => a.at - b.at);
      const t2 = d.transaction('thumbs', 'readwrite');
      for (const r of all.slice(0, count - THUMB_CACHE_MAX)) void t2.store.delete(r.id);
      await t2.done;
    }
  },
  async getKv<T>(key: string): Promise<T | undefined> {
    return (await (await db()).get('kv', key)) as T | undefined;
  },
  async setKv(key: string, value: unknown): Promise<void> {
    await (await db()).put('kv', value, key);
  },
  async faceRows(): Promise<FaceRowRec[]> {
    return (await db()).getAll('faces');
  },
  async putFaceRows(rows: FaceRowRec[]): Promise<void> {
    const tx = (await db()).transaction('faces', 'readwrite');
    for (const r of rows) void tx.store.put(r);
    await tx.done;
  },
  async clearFaces(): Promise<void> {
    const d = await db();
    const tx = d.transaction(['faces', 'kv'], 'readwrite');
    void tx.objectStore('faces').clear();
    void tx.objectStore('kv').delete('facesRev');
    void tx.objectStore('kv').delete('fclusters');
    void tx.objectStore('kv').delete('fnotsame');
    await tx.done;
  },
  /** Wipe the mirror (log out of the vault on this device). */
  async clearMirror(): Promise<void> {
    const d = await db();
    const tx = d.transaction(['folders', 'files', 'kv', 'thumbs', 'faces'], 'readwrite');
    void tx.objectStore('thumbs').clear();
    void tx.objectStore('faces').clear();
    void tx.objectStore('kv').delete('facesRev');
    void tx.objectStore('kv').delete('fclusters');
    void tx.objectStore('kv').delete('fnotsame');
    void tx.objectStore('folders').clear();
    void tx.objectStore('files').clear();
    void tx.objectStore('kv').delete('rev');
    await tx.done;
  },
};
