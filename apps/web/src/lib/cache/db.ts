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
}

let dbp: Promise<IDBPDatabase<VaultDb>> | null = null;

function db() {
  dbp ??= openDB<VaultDb>('televault', 1, {
    upgrade(d) {
      d.createObjectStore('kv');
      d.createObjectStore('folders', { keyPath: 'id' });
      d.createObjectStore('files', { keyPath: 'id' });
      d.createObjectStore('pending', { keyPath: 'id' });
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
  /** Wipe the mirror (log out of the vault on this device). */
  async clearMirror(): Promise<void> {
    const d = await db();
    const tx = d.transaction(['folders', 'files', 'kv'], 'readwrite');
    void tx.objectStore('folders').clear();
    void tx.objectStore('files').clear();
    void tx.objectStore('kv').delete('rev');
    await tx.done;
  },
};
