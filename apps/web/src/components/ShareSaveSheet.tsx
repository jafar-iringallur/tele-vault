import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useFolderOptions } from '../features/browser/MoveDialog';
import { createFolder } from '../lib/drive/actions';
import { syncNow, useDrive } from '../lib/drive/store';
import { toFiles, useIncoming } from '../lib/shareTarget';
import { enqueueUploads } from '../lib/transfers';
import { askText } from './dialogs';
import { Icon } from './icons';
import { Sheet, SheetItem } from './Sheet';

const LAST = 'tv-share-folder';

/** "Save to TeleVault": shown when files are shared into the app. Pick a folder, then upload. */
export function ShareSaveSheet() {
  const items = useIncoming((s) => s.items);
  if (!items || items.length === 0) return null;
  return <Chooser key={items.length} />;
}

function Chooser() {
  const items = useIncoming((s) => s.items)!;
  const folders = useDrive((s) => s.folders);
  const options = useFolderOptions([]);
  const nav = useNavigate();
  const saved = localStorage.getItem(LAST);
  const [folderId, setFolderId] = useState<string | null>(
    saved && folders[saved] && folders[saved].trashedAt === null ? saved : null,
  );
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);

  const label = folderId
    ? (options.find((o) => o.id === folderId)?.label ?? 'Folder')
    : 'All files';
  const close = () => useIncoming.getState().set(null);

  const newFolder = async () => {
    const name = await askText({
      title: 'New folder',
      label: 'Folder name',
      initial: 'Untitled folder',
      confirm: 'Create',
    });
    if (!name) return;
    const before = new Set(Object.keys(useDrive.getState().folders));
    await createFolder(folderId, name);
    await syncNow();
    const made = Object.values(useDrive.getState().folders).find(
      (f) => !before.has(f.id) && f.name === name,
    );
    if (made) setFolderId(made.id);
    setChoosing(false);
  };

  const save = async () => {
    setBusy(true);
    try {
      const files = await toFiles(items);
      if (folderId) localStorage.setItem(LAST, folderId);
      else localStorage.removeItem(LAST);
      enqueueUploads(files, folderId);
      useDrive
        .getState()
        .setToast(
          `Uploading ${files.length} ${files.length === 1 ? 'file' : 'files'}. Keep TeleVault open.`,
        );
      close();
      nav(folderId ? `/f/${folderId}` : '/f/root');
    } catch {
      useDrive.getState().setToast('Could not read the shared files.');
      setBusy(false);
    }
  };

  const names = items.slice(0, 3).map((i) => i.name);
  return (
    <Sheet title="Save to TeleVault" onClose={close}>
      <p className="truncate px-1 pb-3 text-sm text-sub">
        {items.length} {items.length === 1 ? 'file' : 'files'}: {names.join(', ')}
        {items.length > names.length ? ` and ${items.length - names.length} more` : ''}
      </p>
      {!choosing ? (
        <>
          <button
            onClick={() => setChoosing(true)}
            className="flex h-14 w-full items-center gap-4 rounded-2xl bg-paper2 px-4 text-left"
          >
            <Icon name="folder" size={24} className="text-sub" />
            <span className="min-w-0 flex-1">
              <span className="block text-xs text-sub">Save in</span>
              <span className="block truncate text-base font-medium">{label}</span>
            </span>
            <span className="text-sm font-medium text-accent">Change</span>
          </button>
          <div className="mt-4 flex gap-3">
            <button className="btn flex-1" onClick={close} disabled={busy}>
              Cancel
            </button>
            <button className="btn btn-primary flex-1" onClick={() => void save()} disabled={busy}>
              {busy ? 'Starting…' : 'Save'}
            </button>
          </div>
        </>
      ) : (
        <div className="max-h-[50vh] overflow-auto">
          <SheetItem icon="add" label="New folder here…" onClick={() => void newFolder()} />
          <SheetItem
            icon="drive"
            label="All files"
            active={folderId === null}
            onClick={() => {
              setFolderId(null);
              setChoosing(false);
            }}
          />
          {options.map((o) => (
            <SheetItem
              key={o.id}
              icon="folder"
              label={o.label}
              active={folderId === o.id}
              onClick={() => {
                setFolderId(o.id);
                setChoosing(false);
              }}
            />
          ))}
        </div>
      )}
    </Sheet>
  );
}
