import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { askConfirm } from '../../components/dialogs';
import { Icon } from '../../components/icons';
import { useDrive } from '../../lib/drive/store';
import { deleteShare, describeExpiry, loadShares, useShares } from '../../lib/share';
import { EmptyState } from '../browser/Trash';
import { LinkRow } from './ShareDialog';

/** Every link you made, with copy, change-expiry and delete. */
export function SharedLinks({ mobile = false }: { mobile?: boolean }) {
  const shares = useShares((s) => s.shares);
  const loaded = useShares((s) => s.loaded);
  const files = useDrive((s) => s.files);
  const folders = useDrive((s) => s.folders);

  useEffect(() => {
    void loadShares().catch(() => undefined);
  }, []);

  const nameOf = (s: (typeof shares)[number]) =>
    s.kind === 'selection'
      ? `${s.fileIds.length} file${s.fileIds.length === 1 ? '' : 's'}`
      : ((s.kind === 'file' ? files[s.targetId!]?.name : folders[s.targetId!]?.name) ??
        'Removed item');
  const expired = shares.filter((s) => describeExpiry(s.expiresAt).expired);

  const clearExpired = async () => {
    const ok = await askConfirm({
      title: `Delete ${expired.length} expired link${expired.length === 1 ? '' : 's'}?`,
      message: 'They no longer work. This only tidies the list.',
      confirm: 'Delete',
      danger: true,
    });
    if (ok) for (const s of expired) await deleteShare(s.id).catch(() => undefined);
  };

  return (
    <div className="flex h-full flex-col">
      <header className={`flex-none ${mobile ? 'safe-top' : 'px-6 pt-1 pb-2'}`}>
        <div className={`flex items-center gap-2 ${mobile ? 'h-14 px-2' : 'h-14'}`}>
          {mobile && (
            <Link to="/settings" className="icon-btn" aria-label="Back">
              <Icon name="back" />
            </Link>
          )}
          <h1
            className={`min-w-0 flex-1 truncate font-bold tracking-tight ${mobile ? 'text-[26px]' : 'text-[28px]'}`}
          >
            Shared links
          </h1>
          {expired.length > 0 && (
            <button className="btn btn-text" onClick={() => void clearExpired()}>
              Delete expired
            </button>
          )}
        </div>
      </header>
      <div className={`min-h-0 flex-1 overflow-auto pb-10 ${mobile ? 'px-4' : 'px-6'}`}>
        {!loaded ? (
          <div className="flex justify-center p-16">
            <div className="spinner dark" />
          </div>
        ) : shares.length === 0 ? (
          <EmptyState icon="link" title="No shared links">
            Open a file or folder’s menu and choose Share to make a link.
          </EmptyState>
        ) : (
          <ul className="mx-auto flex max-w-2xl flex-col gap-2">
            {shares.map((s) => (
              <LinkRow
                key={s.id}
                s={s}
                title={`${s.kind === 'folder' ? 'Folder' : s.kind === 'selection' ? 'Selection' : 'File'}: ${nameOf(s)}`}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
