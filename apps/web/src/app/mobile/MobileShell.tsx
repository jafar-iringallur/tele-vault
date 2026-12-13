import { useRef, useState } from 'react';
import { NavLink, Outlet, useMatch } from 'react-router-dom';
import { askText } from '../../components/dialogs';
import { Icon, type IconName } from '../../components/icons';
import { ShareSaveSheet } from '../../components/ShareSaveSheet';
import { InstallSheet } from '../../components/InstallSheet';
import { Sheet, SheetItem } from '../../components/Sheet';
import { createFolder } from '../../lib/drive/actions';
import { enqueueUploads } from '../../lib/transfers';

const TABS: { to: string; icon: IconName; label: string; end?: boolean }[] = [
  { to: '/f/root', icon: 'photos', label: 'Files' },
  { to: '/people', icon: 'people', label: 'People' },
  { to: '/starred', icon: 'star', label: 'Starred' },
  { to: '/trash', icon: 'trash', label: 'Trash' },
  { to: '/settings', icon: 'settings', label: 'Settings' },
];

/** Phone frame: content above a bottom tab bar, with a floating add button on the Files tab. */
export function MobileShell() {
  const match = useMatch('/f/:folderId');
  const folderId =
    !match?.params.folderId || match.params.folderId === 'root' ? null : match.params.folderId;
  const picker = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState(false);

  const newFolder = async () => {
    setAdding(false);
    const name = await askText({
      title: 'New folder',
      label: 'Folder name',
      initial: 'Untitled folder',
      confirm: 'Create',
    });
    if (name) await createFolder(folderId, name);
  };

  return (
    <div className="flex h-full flex-col">
      <main className="min-h-0 flex-1">
        <Outlet />
      </main>
      <ShareSaveSheet />

      {match && (
        <button
          aria-label="Add"
          onClick={() => setAdding(true)}
          className="fixed right-4 bottom-[calc(92px+env(safe-area-inset-bottom))] z-30 flex h-14 w-14 items-center justify-center rounded-full bg-accent text-white shadow-[var(--shadow-menu)] active:scale-95"
        >
          <Icon name="add" size={30} />
        </button>
      )}

      <nav aria-label="Primary" className="safe-bottom z-30 flex-none px-4 pt-1 pb-3">
        <div className="flex items-center justify-around rounded-full border border-stroke-faint bg-paper p-1.5 shadow-[var(--shadow-menu)]">
          {TABS.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              end={t.end}
              aria-label={t.label}
              className={({ isActive }) =>
                `flex h-12 items-center justify-center gap-2 rounded-full text-[13px] font-semibold transition-colors ${isActive ? 'bg-accentsoft px-4 text-accent' : 'w-12 text-faint'}`
              }
            >
              {({ isActive }) => (
                <>
                  <Icon name={t.icon} size={23} />
                  {isActive && t.label}
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>

      <input
        ref={picker}
        type="file"
        multiple
        accept="image/*,video/*,audio/*,application/pdf,text/*,*/*"
        hidden
        onChange={(e) => {
          if (e.target.files) enqueueUploads(Array.from(e.target.files), folderId);
          e.target.value = '';
        }}
      />
      {adding && (
        <Sheet title="Add to this folder" onClose={() => setAdding(false)}>
          <SheetItem
            icon="cloudUp"
            label="Upload photos and files"
            onClick={() => {
              setAdding(false);
              picker.current?.click();
            }}
          />
          <SheetItem icon="newFolder" label="New folder" onClick={() => void newFolder()} />
        </Sheet>
      )}
      <InstallSheet />
    </div>
  );
}
