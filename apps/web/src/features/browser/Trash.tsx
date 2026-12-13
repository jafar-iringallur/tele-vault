import { useState } from 'react';
import { askConfirm } from '../../components/dialogs';
import { FileIcon, Icon } from '../../components/icons';
import {
  deleteFileForever,
  deleteFolderForever,
  restoreFile,
  restoreFolder,
  trashRoots,
} from '../../lib/drive/actions';
import { useDrive } from '../../lib/drive/store';
import { formatBytes, formatModified } from '../../lib/format';

/** Shared by the desktop and phone Trash screens. */
export function useTrash() {
  const folders = useDrive((s) => s.folders);
  const files = useDrive((s) => s.files);
  const setToast = useDrive((s) => s.setToast);
  const [busy, setBusy] = useState(false);
  void folders;
  void files; // subscribe: re-render when the drive changes
  const roots = trashRoots();

  const guard = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  };
  const confirmForever = (what: string) =>
    askConfirm({
      title: 'Delete forever?',
      message: `${what} will be permanently deleted from your vault and from Telegram. This cannot be undone.`,
      confirm: 'Delete forever',
      danger: true,
    });

  return {
    roots,
    busy,
    empty: roots.folders.length + roots.files.length === 0,
    restoreFolder: (id: string) => guard(() => restoreFolder(id)),
    restoreFile: (id: string) => guard(() => restoreFile(id)),
    deleteFolder: async (id: string, name: string) => {
      if (await confirmForever(`“${name}” and everything in it`))
        await guard(() => deleteFolderForever(id));
    },
    deleteFile: async (f: Parameters<typeof deleteFileForever>[0]) => {
      if (await confirmForever(`“${f.name}”`)) await guard(() => deleteFileForever(f));
    },
    emptyTrash: async () => {
      if (
        !(await confirmForever(
          `All ${roots.folders.length + roots.files.length} items in the trash`,
        ))
      )
        return;
      await guard(async () => {
        for (const f of roots.folders) await deleteFolderForever(f.id);
        for (const f of roots.files) await deleteFileForever(f);
      });
    },
  };
}

export function EmptyState({
  icon,
  title,
  children,
}: {
  icon: 'folder' | 'cloudUp' | 'search' | 'trash' | 'star' | 'link' | 'lock' | 'people';
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-20 text-center">
      <div className="mb-5 flex h-28 w-28 items-center justify-center rounded-full bg-accentsoft text-accent">
        <Icon name={icon} size={52} />
      </div>
      <h2 className="mb-1 text-[22px] font-bold">{title}</h2>
      {children && <p className="max-w-sm text-sub">{children}</p>}
    </div>
  );
}

export function DesktopTrash() {
  const t = useTrash();
  const row = 'flex min-h-14 items-center gap-4 rounded-2xl px-4 hover:bg-fill';
  return (
    <div className="mx-auto flex h-full max-w-4xl flex-col px-6">
      <div className="flex h-16 flex-none items-center justify-between">
        <h1 className="text-[28px] font-bold tracking-tight">Trash</h1>
        {!t.empty && (
          <button className="btn btn-danger" disabled={t.busy} onClick={() => void t.emptyTrash()}>
            Empty trash
          </button>
        )}
      </div>
      <p className="mb-3 rounded-2xl bg-fill px-4 py-3 text-sm text-sub">
        Items in the trash stay encrypted in Telegram until you delete them forever.
      </p>
      <div className="min-h-0 flex-1 overflow-auto pb-8">
        {t.empty ? (
          <EmptyState icon="trash" title="Trash is empty">
            Items you move to the trash will show up here.
          </EmptyState>
        ) : (
          <ul>
            {t.roots.folders.map((f) => (
              <li key={f.id} className={row}>
                <Icon name="folder" size={22} className="flex-none text-sub" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{f.name}</span>
                <span className="hidden w-28 text-sm text-sub sm:block">
                  {f.trashedAt ? formatModified(f.trashedAt) : ''}
                </span>
                <button
                  className="icon-btn"
                  title="Restore"
                  aria-label={`Restore ${f.name}`}
                  disabled={t.busy}
                  onClick={() => void t.restoreFolder(f.id)}
                >
                  <Icon name="restore" size={20} />
                </button>
                <button
                  className="icon-btn"
                  title="Delete forever"
                  aria-label={`Delete ${f.name} forever`}
                  disabled={t.busy}
                  onClick={() => void t.deleteFolder(f.id, f.name)}
                >
                  <Icon name="trash" size={20} />
                </button>
              </li>
            ))}
            {t.roots.files.map((f) => (
              <li key={f.id} className={row}>
                <span className="flex-none">
                  <FileIcon kind={f.kind} size={22} />
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{f.name}</span>
                <span className="hidden w-28 text-sm text-sub sm:block">
                  {formatBytes(f.sizePlain)}
                </span>
                <button
                  className="icon-btn"
                  title="Restore"
                  aria-label={`Restore ${f.name}`}
                  disabled={t.busy}
                  onClick={() => void t.restoreFile(f.id)}
                >
                  <Icon name="restore" size={20} />
                </button>
                <button
                  className="icon-btn"
                  title="Delete forever"
                  aria-label={`Delete ${f.name} forever`}
                  disabled={t.busy}
                  onClick={() => void t.deleteFile(f)}
                >
                  <Icon name="trash" size={20} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
