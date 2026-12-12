import { useMemo, useState } from 'react';
import { wouldCycle, createFolder } from '../lib/drive/actions';
import { useDrive, type DFolder } from '../lib/drive/store';
import { askText } from './dialogs';
import { Icon } from './icons';
import { Sheet } from './Sheet';

/**
 * Phone folder chooser, like Drive: open folders to go inside, a path bar to go back up, "New
 * folder" always at the top (it makes the folder in the level you are looking at), and a pinned
 * button that names the exact destination.
 */
export function FolderPicker({
  title,
  header,
  initialId = null,
  excludeIds = [],
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string;
  header?: React.ReactNode;
  initialId?: string | null;
  excludeIds?: string[];
  confirmLabel: string;
  onConfirm: (folderId: string | null) => void;
  onClose: () => void;
}) {
  const folders = useDrive((s) => s.folders);
  const [here, setHere] = useState<string | null>(
    initialId && folders[initialId]?.trashedAt === null ? initialId : null,
  );

  const path = useMemo(() => {
    const out: DFolder[] = [];
    const seen = new Set<string>();
    for (let c = here ? folders[here] : undefined; c && !seen.has(c.id);) {
      seen.add(c.id);
      out.unshift(c);
      c = c.parentId ? folders[c.parentId] : undefined;
    }
    return out;
  }, [folders, here]);

  const children = useMemo(
    () =>
      Object.values(folders)
        .filter(
          (f) =>
            f.parentId === here &&
            f.trashedAt === null &&
            !excludeIds.some((id) => wouldCycle(id, f.id)),
        )
        .sort((a, b) => a.name.localeCompare(b.name)),
    [folders, here, excludeIds],
  );

  const newFolder = async () => {
    const name = await askText({
      title: 'New folder',
      label: 'Folder name',
      initial: 'Untitled folder',
      confirm: 'Create',
    });
    if (!name) return;
    setHere(await createFolder(here, name));
  };

  const current = path.length > 0 ? path[path.length - 1]! : null;
  const up = () => setHere(current?.parentId ?? null);

  return (
    <Sheet title={title} onClose={onClose}>
      {header}
      <div className="flex h-11 items-center gap-1">
        {here !== null && (
          <button aria-label="Up one level" className="icon-btn -ml-2" onClick={up}>
            <Icon name="back" size={22} />
          </button>
        )}
        <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto text-sm whitespace-nowrap">
          <button
            className={`rounded-lg px-2 py-1 ${here === null ? 'font-semibold' : 'text-sub'}`}
            onClick={() => setHere(null)}
          >
            All files
          </button>
          {path.map((f) => (
            <span key={f.id} className="flex items-center gap-1">
              <Icon name="right" size={16} className="text-faint" />
              <button
                className={`rounded-lg px-2 py-1 ${f.id === here ? 'font-semibold' : 'text-sub'}`}
                onClick={() => setHere(f.id)}
              >
                {f.name}
              </button>
            </span>
          ))}
        </nav>
        <button className="btn btn-text flex-none gap-1 px-2" onClick={() => void newFolder()}>
          <Icon name="add" size={20} /> New folder
        </button>
      </div>

      <div className="mt-1 h-[38vh] overflow-auto rounded-2xl bg-paper2">
        {children.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-sub">
            No folders here. Tap "New folder" to make one, or save in this folder.
          </p>
        ) : (
          children.map((f) => (
            <button
              key={f.id}
              onClick={() => setHere(f.id)}
              className="flex h-14 w-full items-center gap-4 px-4 text-left text-base active:bg-fill-hover"
            >
              <Icon name="folder" size={24} className="flex-none text-sub" />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <Icon name="right" size={20} className="text-faint" />
            </button>
          ))
        )}
      </div>

      <div className="mt-3 flex gap-3">
        <button className="btn flex-1" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn-primary min-w-0 flex-[2]" onClick={() => onConfirm(here)}>
          <span className="truncate">
            {confirmLabel} {current ? `“${current.name}”` : 'All files'}
          </span>
        </button>
      </div>
    </Sheet>
  );
}
