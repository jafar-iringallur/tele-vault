import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDrive } from '../lib/drive/store';
import { toFiles, useIncoming } from '../lib/shareTarget';
import { enqueueUploads } from '../lib/transfers';
import { FolderPicker } from './FolderPicker';

const LAST = 'tv-share-folder';

/** "Save to TeleVault": shown when files are shared into the app. Pick a folder, then upload. */
export function ShareSaveSheet() {
  const items = useIncoming((s) => s.items);
  if (!items || items.length === 0) return null;
  return <Chooser key={items.length} />;
}

function Chooser() {
  const items = useIncoming((s) => s.items)!;
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const close = () => useIncoming.getState().set(null);

  const save = async (folderId: string | null) => {
    if (busy) return;
    setBusy(true);
    try {
      const files = await toFiles(items);
      if (folderId) localStorage.setItem(LAST, folderId);
      else localStorage.removeItem(LAST);
      enqueueUploads(files, folderId);
      useDrive
        .getState()
        .setToast(`Uploading ${files.length} ${files.length === 1 ? 'file' : 'files'}.`);
      close();
      nav(folderId ? `/f/${folderId}` : '/f/root');
    } catch {
      useDrive.getState().setToast('Could not read the shared files.');
      setBusy(false);
    }
  };

  const names = items.slice(0, 3).map((i) => i.name);
  return (
    <FolderPicker
      title={`Save ${items.length} ${items.length === 1 ? 'file' : 'files'} to TeleVault`}
      header={
        <p className="truncate px-2 pb-2 text-sm text-sub">
          {names.join(', ')}
          {items.length > names.length ? ` and ${items.length - names.length} more` : ''}
        </p>
      }
      initialId={localStorage.getItem(LAST)}
      confirmLabel={busy ? 'Starting…' : 'Save to'}
      onConfirm={(id) => void save(id)}
      onClose={close}
    />
  );
}
