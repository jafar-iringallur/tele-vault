import { create } from 'zustand';
import { askText } from '../components/dialogs';
import { renameFolder } from './drive/actions';
import { useDrive, type DFolder } from './drive/store';
import { onLock, verifyPassword } from './session';

/**
 * Folder locks are a screen lock: a locked folder shows no preview and no contents until the
 * master password is entered. They do not add encryption (everything is already encrypted); they
 * stop someone holding your unlocked phone or browser from browsing a private folder.
 */
interface LockState {
  /** Locked folders opened with the password; anything inside them is open too. */
  open: Set<string>;
}
export const useFolderLock = create<LockState>(() => ({ open: new Set() }));

export const relockFolders = () => useFolderLock.setState({ open: new Set() });
onLock(relockFolders);

/** Lock folders again when the page was out of sight for more than a minute. */
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt > 60_000) relockFolders();
});

/** Ids of folders whose contents are hidden right now: locked and not yet opened, or inside one. */
export function hiddenFolderIds(folders: Record<string, DFolder>, open: Set<string>): Set<string> {
  const memo = new Map<string, boolean>();
  const hidden = (id: string, depth = 0): boolean => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    const f = folders[id];
    let r = false;
    if (f && depth < 64)
      r = (f.locked && !open.has(id)) || (!!f.parentId && hidden(f.parentId, depth + 1));
    memo.set(id, r);
    return r;
  };
  const out = new Set<string>();
  for (const id of Object.keys(folders)) if (hidden(id)) out.add(id);
  return out;
}

/** Asks for the master password until it is right or the person gives up. */
export async function askMasterPassword(title: string, note?: string): Promise<boolean> {
  let wrong = false;
  for (;;) {
    const pw = await askText({
      title,
      label: 'Master password',
      confirm: 'Unlock',
      secret: true,
      note: wrong ? 'Wrong password. Try again.' : note,
    });
    if (!pw) return false;
    try {
      if (await verifyPassword(pw)) return true;
      wrong = true;
    } catch (e) {
      useDrive
        .getState()
        .setToast(e instanceof Error ? e.message : 'Could not check the password.');
      return false;
    }
  }
}

/** Opens a locked folder for this visit. Resolves true when it is open. */
export async function unlockFolder(folder: DFolder): Promise<boolean> {
  const { folders } = useDrive.getState();
  const hidden = hiddenFolderIds(folders, useFolderLock.getState().open);
  if (!hidden.has(folder.id)) return true;
  // Find the outermost locked folder that is still closed and open that one.
  let target: DFolder = folder;
  const seen = new Set<string>();
  for (
    let c: DFolder | undefined = folder;
    c && !seen.has(c.id);
    c = c.parentId ? folders[c.parentId] : undefined
  ) {
    seen.add(c.id);
    if (c.locked && !useFolderLock.getState().open.has(c.id)) target = c;
  }
  if (!(await askMasterPassword(`Open “${target.name}”`, 'This folder is locked.'))) return false;
  useFolderLock.setState((s) => ({ open: new Set(s.open).add(target.id) }));
  return true;
}

export async function lockFolder(folder: DFolder): Promise<void> {
  await renameFolder(folder.id, folder.name, true);
  useFolderLock.setState((s) => {
    const open = new Set(s.open);
    open.delete(folder.id);
    return { open };
  });
}

export async function removeFolderLock(folder: DFolder): Promise<void> {
  if (!(await askMasterPassword(`Remove lock from “${folder.name}”`))) return;
  await renameFolder(folder.id, folder.name, false);
}
