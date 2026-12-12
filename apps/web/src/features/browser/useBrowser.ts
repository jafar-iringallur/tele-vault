import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { askConfirm, askText } from '../../components/dialogs';
import {
  moveItem,
  renameFile,
  renameFolder,
  setStarred,
  trashFile,
  trashFolder,
} from '../../lib/drive/actions';
import {
  breadcrumbs,
  childrenOf,
  descendants,
  useDrive,
  type DFile,
  type DFolder,
} from '../../lib/drive/store';
import { hiddenFolderIds, unlockFolder, useFolderLock } from '../../lib/folderLock';
import { downloadToDevice } from '../../lib/transfers';
import { useUi } from '../../lib/ui';

export type Entry = { kind: 'folder'; item: DFolder } | { kind: 'file'; item: DFile };

export interface FileGroup {
  label: string | null;
  files: DFile[];
}

const DAY = 86_400_000;
function dayLabel(ms: number): string {
  const d = new Date(ms);
  const today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(today) - start(d)) / DAY);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, {
    weekday: diff < 7 ? 'long' : undefined,
    month: 'short',
    day: 'numeric',
    year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric',
  });
}

/** Everything a browsing screen needs, shared by the desktop and the phone UI. */
export function useBrowser(folderId: string | null, opts: { starred?: boolean }) {
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const folders = useDrive((s) => s.folders);
  const files = useDrive((s) => s.files);
  const loaded = useDrive((s) => s.loaded);
  const syncing = useDrive((s) => s.syncing);
  const sort = useUi((s) => s.sort);
  const query = useUi((s) => s.query);
  const setQuery = useUi((s) => s.setQuery);

  const [sel, setSel] = useState<Set<string>>(new Set());
  const [moving, setMoving] = useState<Entry[] | null>(null);
  const [sharing, setSharingRaw] = useState<Entry | Entry[] | null>(null);
  const openLocks = useFolderLock((s) => s.open);
  /** Folders whose contents stay hidden until the master password is entered. */
  const hidden = useMemo(() => hiddenFolderIds(folders, openLocks), [folders, openLocks]);
  const visibleFile = (f: DFile) => !f.folderId || !hidden.has(f.folderId);

  const q = query.trim().toLowerCase();
  const searching = q.length > 0;

  const { subFolders, subFiles } = useMemo(() => {
    let fo: DFolder[];
    let fi: DFile[];
    if (searching) {
      fo = Object.values(folders).filter(
        (f) =>
          f.trashedAt === null &&
          f.name.toLowerCase().includes(q) &&
          !(f.parentId && hidden.has(f.parentId)),
      );
      fi = Object.values(files).filter(
        (f) => f.trashedAt === null && f.name.toLowerCase().includes(q) && visibleFile(f),
      );
    } else if (opts.starred) {
      fo = [];
      fi = Object.values(files).filter((f) => f.trashedAt === null && f.favorite && visibleFile(f));
    } else {
      const closed = folderId !== null && hidden.has(folderId);
      const c = childrenOf({ folders, files }, folderId);
      fo = closed ? [] : c.folders;
      fi = closed ? [] : c.files;
    }
    const cmp = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
    fo = [...fo].sort((a, b) => cmp(a.name, b.name));
    fi = [...fi].sort((a, b) =>
      sort === 'oldest'
        ? a.sortTime - b.sortTime
        : sort === 'name'
          ? cmp(a.name, b.name)
          : sort === 'size'
            ? b.sizePlain - a.sizePlain
            : b.sortTime - a.sortTime,
    );
    return { subFolders: fo, subFiles: fi };
  }, [folders, files, folderId, searching, opts.starred, q, sort, hidden]);

  const groups: FileGroup[] = useMemo(() => {
    if (sort !== 'newest' && sort !== 'oldest') return [{ label: null, files: subFiles }];
    const out: FileGroup[] = [];
    for (const f of subFiles) {
      const label = dayLabel(f.sortTime);
      const last = out[out.length - 1];
      if (last?.label === label) last.files.push(f);
      else out.push({ label, files: [f] });
    }
    return out;
  }, [subFiles, sort]);

  /** Item count and a cover image per folder, for the folder tiles. */
  const stats = useMemo(() => {
    const m = new Map<string, { count: number; cover?: DFile; hidden: boolean }>();
    const bump = (id: string | null) => {
      if (!id) return undefined;
      let s = m.get(id);
      if (!s) m.set(id, (s = { count: 0, hidden: hidden.has(id) }));
      return s;
    };
    for (const f of Object.values(folders))
      if (f.trashedAt === null) {
        const s = bump(f.parentId);
        if (s) s.count++;
      }
    for (const f of Object.values(files)) {
      if (f.trashedAt !== null) continue;
      const s = bump(f.folderId);
      if (!s) continue;
      s.count++;
      if (!s.hidden && f.kind === 'image' && (!s.cover || f.sortTime > s.cover.sortTime))
        s.cover = f;
    }
    return m;
  }, [folders, files, hidden]);

  const crumbs = useMemo(() => breadcrumbs(folders, folderId), [folders, folderId]);
  const current = folderId ? folders[folderId] : undefined;
  const missing = folderId !== null && loaded && !current;
  /** The folder being viewed is locked (or inside a locked one) and still closed. */
  const gated = current && hidden.has(current.id) ? current : null;

  const entries: Entry[] = useMemo(
    () => [
      ...subFolders.map((item) => ({ kind: 'folder' as const, item })),
      ...subFiles.map((item) => ({ kind: 'file' as const, item })),
    ],
    [subFolders, subFiles],
  );
  const selected = entries.filter((e) => sel.has(e.item.id));

  useEffect(() => setSel(new Set()), [folderId, q]);

  const previewId = sp.get('v');
  const rawPreview = previewId ? files[previewId] : undefined;
  const previewFile = rawPreview && visibleFile(rawPreview) ? rawPreview : undefined;

  const open = async (e: Entry) => {
    if (e.kind === 'folder') {
      if (hidden.has(e.item.id) && !(await unlockFolder(e.item))) return;
      setQuery('');
      nav(`/f/${e.item.id}`);
    } else setSp({ v: e.item.id });
  };
  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const rename = async (e: Entry) => {
    const name = await askText({
      title: 'Rename',
      label: 'Name',
      initial: e.item.name,
      confirm: 'Rename',
    });
    if (!name || name === e.item.name) return;
    await (e.kind === 'folder' ? renameFolder(e.item.id, name) : renameFile(e.item.id, name));
  };
  const trash = async (list: Entry[]) => {
    for (const e of list)
      await (e.kind === 'folder' ? trashFolder(e.item.id) : trashFile(e.item.id));
    setSel(new Set());
  };
  const star = async (list: Entry[]) => {
    const fl = list.filter((e): e is Extract<Entry, { kind: 'file' }> => e.kind === 'file');
    if (fl.length === 0) return;
    await setStarred(
      fl.map((e) => e.item.id),
      !fl.every((e) => e.item.favorite),
    );
  };
  const download = async (list: Entry[]) => {
    // A folder downloads as the files inside it (all levels), one after another.
    const seen = new Map<string, DFile>();
    for (const e of list) {
      if (e.kind === 'file') seen.set(e.item.id, e.item);
      else if (hidden.has(e.item.id) && !(await unlockFolder(e.item))) continue;
      else
        for (const f of descendants({ folders, files }, e.item.id).files)
          if (f.trashedAt === null) seen.set(f.id, f);
    }
    const all = [...seen.values()];
    if (all.length === 0) {
      useDrive.getState().setToast('There are no files to download.');
      return;
    }
    if (all.length > 10) {
      const ok = await askConfirm({
        title: `Download ${all.length} files?`,
        message: 'They will be saved one by one.',
        confirm: 'Download',
      });
      if (!ok) return;
    }
    for (const f of all) await downloadToDevice(f, { memory: all.length > 1 });
  };
  const moveTo = (target: string | null) => {
    for (const e of moving ?? []) void moveItem(e.kind, e.item.id, target);
    setMoving(null);
    setSel(new Set());
  };

  /** Sharing a locked folder asks for the password first. */
  const setSharing = (t: Entry | Entry[] | null) => {
    if (!t) return setSharingRaw(null);
    void (async () => {
      for (const e of Array.isArray(t) ? t : [t])
        if (e.kind === 'folder' && hidden.has(e.item.id) && !(await unlockFolder(e.item))) return;
      setSharingRaw(t);
    })();
  };

  return {
    nav,
    gated,
    hidden,
    folders,
    files,
    loaded,
    syncing,
    sort,
    query,
    searching,
    subFolders,
    subFiles,
    groups,
    stats,
    crumbs,
    current,
    missing,
    entries,
    sel,
    setSel,
    selected,
    toggle,
    clearSel: () => setSel(new Set()),
    selectAll: () => setSel(new Set(entries.map((e) => e.item.id))),
    moving,
    setMoving,
    sharing,
    setSharing,
    moveTo,
    previewId,
    previewFile,
    setPreview: (id: string, replace = false) => setSp({ v: id }, { replace }),
    closePreview: () => (window.history.length > 1 ? nav(-1) : setSp({}, { replace: true })),
    open,
    rename,
    trash,
    download,
    star,
  };
}

export type Browser = ReturnType<typeof useBrowser>;
