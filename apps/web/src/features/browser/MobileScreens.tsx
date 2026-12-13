import { Link } from 'react-router-dom';
import { CameraBackupCard } from '../../components/CameraBackupCard';
import { AppLockCard } from '../../components/AppLockCard';
import { ANDROID_APK_URL, apiBase, clearServer, isNativeApp } from '../../lib/env';
import { useState } from 'react';
import { FileIcon, Icon } from '../../components/icons';
import { Sheet, SheetItem } from '../../components/Sheet';
import { InstallSheet } from '../../components/InstallSheet';
import { useInstallMode } from '../../lib/install';
import { KeepUnlocked } from '../../components/KeepUnlocked';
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
  const canInstall = useInstallMode() !== null;
  const [installOpen, setInstallOpen] = useState(false);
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
        {isNativeApp && <AppLockCard />}
        {isNativeApp && <CameraBackupCard />}
        {!isNativeApp && /android/i.test(navigator.userAgent) && (
          <section className="rounded-3xl bg-paper2 p-4">
            <h2 className="mb-1 text-sm font-semibold text-sub">Android app</h2>
            <p className="mb-3 text-sm text-sub">
              Backs up new photos automatically, even when the app is closed.
            </p>
            <a className="btn btn-block no-underline" href={ANDROID_APK_URL}>
              Download for Android
            </a>
          </section>
        )}
        <section className="rounded-3xl bg-paper2 p-4">
          <h2 className="mb-1 text-sm font-semibold text-sub">Sharing and trash</h2>
          <Link to="/shared" className="btn btn-block no-underline">
            <Icon name="link" size={20} /> Shared links
          </Link>
          <Link to="/trash" className="btn btn-block mt-2 no-underline">
            <Icon name="trash" size={20} /> Trash
          </Link>
        </section>
        {canInstall && (
          <section className="rounded-3xl bg-paper2 p-4">
            <h2 className="mb-1 text-sm font-semibold text-sub">App</h2>
            <button className="btn btn-block" onClick={() => setInstallOpen(true)}>
              <Icon name="add" size={20} /> Install TeleVault
            </button>
          </section>
        )}
        <section className="rounded-3xl bg-paper2 p-4">
          <h2 className="mb-1 text-sm font-semibold text-sub">Security</h2>
          <p className="mb-3 text-sm text-sub">
            Files are encrypted with your master password on this device; Telegram only holds
            ciphertext.
          </p>
          <div className="mb-3">
            <KeepUnlocked />
          </div>
          <button className="btn btn-block" onClick={() => useSession.getState().lock()}>
            <Icon name="lock" size={20} /> Lock vault now
          </button>
          {isNativeApp && (
            <div className="mt-3 text-sm text-sub">
              Server: {apiBase()}{' '}
              <button
                className="btn-text underline"
                onClick={() => {
                  clearServer();
                  location.reload();
                }}
              >
                Change
              </button>
            </div>
          )}
        </section>
      </div>
      <InstallSheet open={installOpen} onClose={() => setInstallOpen(false)} />
    </div>
  );
}
