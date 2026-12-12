import { encryptField, uuidv7 } from '@televault/shared';
import { api } from '../api/client';
import type { BatchOp, FileDto, FolderDto } from '../api/types';
import { requireKeys } from '../session';
import {
  descendants,
  folderLabel,
  isInsideTrashedFolder,
  recordRows,
  syncNow,
  useDrive,
  type DFile,
  type DFolder,
} from './store';
import { getStorage } from '../telegram/storage';

const toast = (m: string) => useDrive.getState().setToast(m);

/**
 * Optimistic update: change local state at once, roll back with a toast if the API fails.
 * `apply` returns the function that undoes it.
 */
async function optimistic(apply: () => () => void, call: () => Promise<void>, failMsg: string) {
  const undo = apply();
  try {
    await call();
  } catch (e) {
    undo();
    toast(`${failMsg}: ${e instanceof Error ? e.message : 'failed'}`);
  }
}

function patchLocal(
  kind: 'folders' | 'files',
  ids: string[],
  patch: Partial<DFolder & DFile>,
): () => void {
  const before = useDrive.getState()[kind] as Record<string, DFolder & DFile>;
  const saved = Object.fromEntries(ids.filter((id) => before[id]).map((id) => [id, before[id]!]));
  useDrive.setState((s) => {
    const next = { ...(s[kind] as Record<string, DFolder & DFile>) };
    for (const id of ids) if (next[id]) next[id] = { ...next[id]!, ...patch };
    return { [kind]: next } as never;
  });
  return () => useDrive.setState((s) => ({ [kind]: { ...s[kind], ...saved } }) as never);
}

export async function createFolder(parentId: string | null, name: string): Promise<string> {
  const { meta } = requireKeys();
  const id = uuidv7();
  const nameEnc = await encryptField(meta, folderLabel(name, false), 'folders', 'name_enc', id);
  const row = await api.createFolder({ id, parentId, nameEnc });
  await recordRows([row], []);
  return id;
}

export async function renameFolder(
  id: string,
  name: string,
  locked = useDrive.getState().folders[id]?.locked ?? false,
): Promise<void> {
  const { meta } = requireKeys();
  const nameEnc = await encryptField(meta, folderLabel(name, locked), 'folders', 'name_enc', id);
  await optimistic(
    () => patchLocal('folders', [id], { name, locked }),
    async () => void (await recordRows([await api.patchFolder(id, { nameEnc })], [])),
    'Rename failed',
  );
}

export async function renameFile(id: string, name: string): Promise<void> {
  const { meta } = requireKeys();
  const nameEnc = await encryptField(meta, name, 'files', 'name_enc', id);
  await optimistic(
    () => patchLocal('files', [id], { name }),
    async () => void (await recordRows([], [await api.patchFile(id, { nameEnc })])),
    'Rename failed',
  );
}

/** Star or unstar files (any kind). Optimistic, rolled back if the server refuses. */
export async function setStarred(ids: string[], favorite: boolean): Promise<void> {
  await optimistic(
    () => patchLocal('files', ids, { favorite }),
    async () => {
      const rows = await Promise.all(ids.map((id) => api.patchFile(id, { favorite })));
      await recordRows([], rows);
    },
    favorite ? 'Could not star' : 'Could not remove star',
  );
}

/** True if `target` is `id` itself or inside it: moving there would create a cycle. */
export function wouldCycle(id: string, target: string | null): boolean {
  const { folders } = useDrive.getState();
  const seen = new Set<string>();
  let cur = target;
  while (cur && !seen.has(cur)) {
    if (cur === id) return true;
    seen.add(cur);
    cur = folders[cur]?.parentId ?? null;
  }
  return false;
}

export async function moveItem(
  kind: 'folder' | 'file',
  id: string,
  target: string | null,
): Promise<void> {
  if (kind === 'folder' && wouldCycle(id, target)) {
    toast('A folder cannot be moved into itself.');
    return;
  }
  if (kind === 'folder') {
    await optimistic(
      () => patchLocal('folders', [id], { parentId: target }),
      async () => void (await recordRows([await api.patchFolder(id, { parentId: target })], [])),
      'Move failed',
    );
  } else {
    await optimistic(
      () => patchLocal('files', [id], { folderId: target }),
      async () => void (await recordRows([], [await api.patchFile(id, { folderId: target })])),
      'Move failed',
    );
  }
}

const chunk = <T>(xs: T[], n: number): T[][] =>
  Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

/** Trash or restore a file, or a folder with its whole subtree in /v1/batch calls of up to 100. */
async function setTrashed(items: { folders: DFolder[]; files: DFile[] }, trashed: boolean) {
  const ops: BatchOp[] = [
    ...items.folders.map((f) => ({ op: 'patch_folder' as const, id: f.id, patch: { trashed } })),
    ...items.files.map((f) => ({ op: 'patch_file' as const, id: f.id, patch: { trashed } })),
  ];
  const now = Date.now();
  const undoF = patchLocal(
    'folders',
    items.folders.map((f) => f.id),
    { trashedAt: trashed ? now : null },
  );
  const undoD = patchLocal(
    'files',
    items.files.map((f) => f.id),
    { trashedAt: trashed ? now : null },
  );
  try {
    for (const group of chunk(ops, 100)) await api.batch(group);
  } catch (e) {
    undoF();
    undoD();
    toast(`${trashed ? 'Trash' : 'Restore'} failed: ${e instanceof Error ? e.message : 'failed'}`);
    return;
  }
  // The batch shares one rev; a delta sync brings the authoritative rows.
  await syncNow();
}

export async function trashFile(id: string) {
  const f = useDrive.getState().files[id];
  if (f) await setTrashed({ folders: [], files: [f] }, true);
}

export async function trashFolder(id: string) {
  const s = useDrive.getState();
  const root = s.folders[id];
  if (!root) return;
  const sub = descendants(s, id);
  await setTrashed(
    {
      folders: [root, ...sub.folders].filter((f) => f.trashedAt === null),
      files: sub.files.filter((f) => f.trashedAt === null),
    },
    true,
  );
}

export async function restoreFile(id: string) {
  const f = useDrive.getState().files[id];
  if (f) await setTrashed({ folders: [], files: [f] }, false);
}

export async function restoreFolder(id: string) {
  const s = useDrive.getState();
  const root = s.folders[id];
  if (!root) return;
  const sub = descendants(s, id);
  await setTrashed({ folders: [root, ...sub.folders], files: sub.files }, false);
}

/** Delete forever: Telegram messages first, then the D1 tombstone. */
export async function deleteFileForever(file: DFile): Promise<void> {
  const storage = await getStorage();
  await storage.deleteMessages(file.tgParts.map((p) => p.msgId));
  await api.deleteFile(file.id);
  useDrive.setState((s) => {
    const files = { ...s.files };
    delete files[file.id];
    return { files };
  });
  await syncNow();
}

export async function deleteFolderForever(id: string): Promise<void> {
  const s = useDrive.getState();
  const sub = descendants(s, id);
  for (const f of sub.files) await deleteFileForever(f);
  // Deepest folders first so no row ever points at a missing parent.
  const all = [...sub.folders, s.folders[id]!].filter(Boolean);
  const depth = (f: DFolder) => {
    let d = 0;
    let cur: DFolder | undefined = f;
    while (cur?.parentId) {
      d++;
      cur = s.folders[cur.parentId];
    }
    return d;
  };
  for (const f of all.sort((a, b) => depth(b) - depth(a))) await api.deleteFolder(f.id);
  await syncNow();
}

/** Items shown in Trash: trashed, but not just because an ancestor folder was trashed. */
export function trashRoots(): { folders: DFolder[]; files: DFile[] } {
  const { folders, files } = useDrive.getState();
  return {
    folders: Object.values(folders).filter(
      (f) => f.trashedAt !== null && !isInsideTrashedFolder(folders, f.parentId),
    ),
    files: Object.values(files).filter(
      (f) => f.trashedAt !== null && !isInsideTrashedFolder(folders, f.folderId),
    ),
  };
}

export type { FileDto, FolderDto };
