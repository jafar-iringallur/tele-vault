import { decryptField } from '@televault/shared';
import { create } from 'zustand';
import { api } from '../api/client';
import type { FileDto, FolderDto } from '../api/types';
import { cache } from '../cache/db';
import { onLock, requireKeys } from '../session';

export interface DFolder {
  id: string;
  parentId: string | null;
  name: string;
  /** Needs the master password to open. Stored as a hidden prefix on the encrypted name. */
  locked: boolean;
  trashedAt: number | null;
  createdAt: number;
  updatedAt: number;
  rev: number;
}

export interface DFile {
  id: string;
  folderId: string | null;
  name: string;
  mime: string;
  kind: string;
  sizePlain: number;
  sizeEnc: number;
  chunkCount: number;
  fkWrapped: string;
  dedupMac: string | null;
  tgParts: FileDto['tgParts'];
  favorite: boolean;
  sortTime: number;
  trashedAt: number | null;
  createdAt: number;
  updatedAt: number;
  rev: number;
  /** Pre-rendered image for development demo data only; never set for real files. */
  demoUrl?: string;
}

interface DriveState {
  folders: Record<string, DFolder>;
  files: Record<string, DFile>;
  loaded: boolean;
  syncing: boolean;
  syncError: string | null;
  toast: string | null;
  setToast: (t: string | null) => void;
}

export const useDrive = create<DriveState>((set) => ({
  folders: {},
  files: {},
  loaded: false,
  syncing: false,
  syncError: null,
  toast: null,
  setToast: (toast) => set({ toast }),
}));

const UNREADABLE = '⚠ unreadable';

/** A private-use character in front of a folder name marks it locked; the server never sees it. */
export const LOCK_MARK = '\uE000';
export const folderLabel = (name: string, locked: boolean) => (locked ? LOCK_MARK + name : name);

export async function decryptFolder(meta: CryptoKey, r: FolderDto): Promise<DFolder> {
  let name = UNREADABLE;
  try {
    name = await decryptField(meta, r.nameEnc, 'folders', 'name_enc', r.id);
  } catch {
    // keep the placeholder; one bad row must not break the drive
  }
  const locked = name.startsWith(LOCK_MARK);
  if (locked) name = name.slice(LOCK_MARK.length);
  return {
    id: r.id,
    parentId: r.parentId,
    name,
    locked,
    trashedAt: r.trashedAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    rev: r.rev,
  };
}

export async function decryptFile(meta: CryptoKey, r: FileDto): Promise<DFile> {
  let name = UNREADABLE;
  let mime = 'application/octet-stream';
  try {
    name = await decryptField(meta, r.nameEnc, 'files', 'name_enc', r.id);
    mime = await decryptField(meta, r.mimeEnc, 'files', 'mime_enc', r.id);
  } catch {
    // see above
  }
  return {
    id: r.id,
    folderId: r.folderId,
    name,
    mime,
    kind: r.kind,
    sizePlain: r.sizePlain,
    sizeEnc: r.sizeEnc,
    chunkCount: r.chunkCount,
    fkWrapped: r.fkWrapped,
    dedupMac: r.dedupMac,
    tgParts: r.tgParts,
    favorite: r.favorite,
    sortTime: r.sortTime,
    trashedAt: r.trashedAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    rev: r.rev,
  };
}

/** Merge server rows into memory. Older revs never overwrite newer ones (retries, races). */
export async function applyRows(folders: FolderDto[], files: FileDto[]): Promise<void> {
  const { meta } = requireKeys();
  const df = await Promise.all(folders.map((f) => decryptFolder(meta, f)));
  const dfi = await Promise.all(files.map((f) => decryptFile(meta, f)));
  useDrive.setState((s) => {
    const nextFolders = { ...s.folders };
    const nextFiles = { ...s.files };
    folders.forEach((raw, i) => {
      const cur = nextFolders[raw.id];
      if (raw.deleted) delete nextFolders[raw.id];
      else if (!cur || cur.rev <= raw.rev) nextFolders[raw.id] = df[i]!;
    });
    files.forEach((raw, i) => {
      const cur = nextFiles[raw.id];
      if (raw.deleted) delete nextFiles[raw.id];
      else if (!cur || cur.rev <= raw.rev) nextFiles[raw.id] = dfi[i]!;
    });
    return { folders: nextFolders, files: nextFiles };
  });
}

/** Render at once from the encrypted IndexedDB mirror. */
export async function loadFromCache(): Promise<void> {
  const { folders, files } = await cache.all();
  await applyRows(folders, files);
  useDrive.setState({ loaded: true });
}

let syncing: Promise<void> | null = null;

/** Delta sync from the last known rev, paged. Safe to call often; concurrent calls share one run. */
export function syncNow(): Promise<void> {
  syncing ??= (async () => {
    useDrive.setState({ syncing: true, syncError: null });
    try {
      let since = await cache.getRev();
      for (;;) {
        const page = await api.sync(since);
        await cache.applyRows(page.folders, page.files, page.nextSince);
        await applyRows(page.folders, page.files);
        since = page.nextSince;
        if (!page.hasMore) break;
      }
    } catch (e) {
      useDrive.setState({ syncError: e instanceof Error ? e.message : 'Sync failed' });
    } finally {
      useDrive.setState({ syncing: false, loaded: true });
      syncing = null;
    }
  })();
  return syncing;
}

/** Record a row the server just returned (optimistic updates, uploads) in cache + memory. */
export async function recordRows(folders: FolderDto[], files: FileDto[]): Promise<void> {
  // Do not advance the stored rev: other clients' changes in between still need syncing.
  const rev = await cache.getRev();
  await cache.applyRows(folders, files, rev);
  await applyRows(folders, files);
}

export function resetDrive(): void {
  useDrive.setState({ folders: {}, files: {}, loaded: false, syncing: false, syncError: null });
}
onLock(resetDrive);

/** Delta sync on focus and every 60 s while visible. */
export function startBackgroundSync(): () => void {
  const tick = () => {
    if (document.visibilityState === 'visible') void syncNow();
  };
  const timer = setInterval(tick, 60_000);
  document.addEventListener('visibilitychange', tick);
  window.addEventListener('focus', tick);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', tick);
    window.removeEventListener('focus', tick);
  };
}

// ---- selectors ----------------------------------------------------------------------------

export function childrenOf(
  state: Pick<DriveState, 'folders' | 'files'>,
  folderId: string | null,
): { folders: DFolder[]; files: DFile[] } {
  const folders = Object.values(state.folders)
    .filter((f) => f.parentId === folderId && f.trashedAt === null)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const files = Object.values(state.files)
    .filter((f) => f.folderId === folderId && f.trashedAt === null)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { folders, files };
}

export function breadcrumbs(folders: Record<string, DFolder>, folderId: string | null): DFolder[] {
  const out: DFolder[] = [];
  const seen = new Set<string>();
  let cur = folderId ? folders[folderId] : undefined;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.unshift(cur);
    cur = cur.parentId ? folders[cur.parentId] : undefined;
  }
  return out;
}

export function descendants(
  state: Pick<DriveState, 'folders' | 'files'>,
  folderId: string,
): { folders: DFolder[]; files: DFile[] } {
  const outFolders: DFolder[] = [];
  const queue = [folderId];
  while (queue.length) {
    const id = queue.pop()!;
    for (const f of Object.values(state.folders)) {
      if (f.parentId === id) {
        outFolders.push(f);
        queue.push(f.id);
      }
    }
  }
  const ids = new Set([folderId, ...outFolders.map((f) => f.id)]);
  const outFiles = Object.values(state.files).filter(
    (f) => f.folderId !== null && ids.has(f.folderId),
  );
  return { folders: outFolders, files: outFiles };
}

export const isInsideTrashedFolder = (
  folders: Record<string, DFolder>,
  parentId: string | null,
): boolean => {
  const seen = new Set<string>();
  let cur = parentId ? folders[parentId] : undefined;
  while (cur && !seen.has(cur.id)) {
    if (cur.trashedAt !== null) return true;
    seen.add(cur.id);
    cur = cur.parentId ? folders[cur.parentId] : undefined;
  }
  return false;
};
