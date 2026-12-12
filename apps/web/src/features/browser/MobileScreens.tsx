import { useState } from 'react';
import { FileIcon, Icon } from '../../components/icons';
import { Sheet, SheetItem } from '../../components/Sheet';
import { ThemePicker } from '../../components/ThemePicker';
import { formatBytes, formatModified } from '../../lib/format';
import { useSession } from '../../lib/session';
import { useUsage } from '../../lib/usage';
import { EmptyState, useTrash } from './Trash';

type Target =
  | { kind: 'folder'; id: string; name: string }
  | { kind: 'file'; file: Parameters<ReturnType<typeof useTrash>['deleteFile']>[0] };

export function MobileTrash() {
  const t = useTrash();
  const [target, setTarget] = useState<Target | null>(null);
  const name = target ? (target.kind === 'folder' ? target.name : target.file.name) : '';
  return (
    <div className="flex h-full flex-col">
      <header className="safe-top flex-none">
        <div className="flex h-14 items-center px-4">
          <h1 className="flex-1 text-[26px] font-bold tracking-tight">Trash</h1>
          {!t.empty && (
            <button
              className="btn btn-text text-danger"
              disabled={t.busy}
              onClick={() => void t.emptyTrash()}
            >
              Empty
            </button>
          )}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-auto pb-6">
        {t.empty ? (
          <EmptyState icon="trash" title="Trash is empty">
            Deleted items appear here until you remove them for good.
          </EmptyState>
        ) : (
          <ul className="px-3">
            {t.roots.folders.map((f) => (
              <Row
                key={f.id}
                icon={<Icon name="folder" size={26} className="text-sub" />}
                title={f.name}
                meta={f.trashedAt ? formatModified(f.trashedAt) : ''}
                onClick={() => setTarget({ kind: 'folder', id: f.id, name: f.name })}
              />
            ))}
            {t.roots.files.map((f) => (
              <Row
                key={f.id}
                icon={<FileIcon kind={f.kind} size={26} />}
                title={f.name}
                meta={formatBytes(f.sizePlain)}
                onClick={() => setTarget({ kind: 'file', file: f })}
              />
            ))}
          </ul>
        )}
      </div>
      {target && (
        <Sheet title={name} onClose={() => setTarget(null)}>
          <SheetItem
            icon="restore"
            label="Restore"
            onClick={() => {
              void (target.kind === 'folder'
                ? t.restoreFolder(target.id)
                : t.restoreFile(target.file.id));
              setTarget(null);
            }}
          />
          <SheetItem
            icon="trash"
            label="Delete forever"
            danger
            onClick={() => {
              void (target.kind === 'folder'
                ? t.deleteFolder(target.id, target.name)
                : t.deleteFile(target.file));
              setTarget(null);
            }}
          />
        </Sheet>
      )}
    </div>
  );
}

function Row({
  icon,
  title,
  meta,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  meta: string;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        onClick={onClick}
        className="flex h-16 w-full items-center gap-4 rounded-2xl px-3 text-left active:bg-fill-hover"
      >
        <span className="flex h-11 w-11 flex-none items-center justify-center rounded-xl bg-fill">
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-medium">{title}</span>
          <span className="text-xs text-sub">{meta}</span>
        </span>
        <Icon name="more" size={22} className="text-faint" />
      </button>
    </li>
  );
}

export function MobileSettings() {
  const usage = useUsage();
  return (
    <div className="flex h-full flex-col">
      <header className="safe-top flex-none">
        <div className="flex h-14 items-center px-4">
          <h1 className="text-[26px] font-bold tracking-tight">Settings</h1>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-4 pb-8">
        <section className="rounded-3xl bg-accentsoft p-5">
          <div className="text-3xl font-bold">{formatBytes(usage.bytes)}</div>
          <div className="mt-1 text-sm text-sub">
            {usage.count} file{usage.count === 1 ? '' : 's'} stored, encrypted, in your Telegram
            channel
          </div>
        </section>
        <section className="rounded-3xl bg-paper2 p-4">
          <h2 className="mb-3 text-sm font-semibold text-sub">Appearance</h2>
          <ThemePicker />
        </section>
        <section className="rounded-3xl bg-paper2 p-4">
          <h2 className="mb-1 text-sm font-semibold text-sub">Security</h2>
          <p className="mb-3 text-sm text-sub">
            Your vault locks itself after 15 minutes of inactivity. Files are encrypted with your
            master password on this device; Telegram only holds ciphertext.
          </p>
          <button className="btn btn-block" onClick={() => useSession.getState().lock()}>
            <Icon name="lock" size={20} /> Lock vault now
          </button>
        </section>
      </div>
    </div>
  );
}
