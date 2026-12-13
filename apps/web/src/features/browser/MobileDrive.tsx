import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Icon } from '../../components/icons';
import { Sheet, SheetItem } from '../../components/Sheet';
import { FileTile, FolderTile } from '../../components/Tiles';
import { SORT_LABEL, useUi, type SortMode } from '../../lib/ui';
import type { DFolder } from '../../lib/drive/store';
import { ShareFor } from '../share/ShareDialog';
import { MoveSheet } from './MoveDialog';
import { MobileViewer } from './MobileViewer';
import { canSendCopy, sendCopies } from '../../lib/transfers';
import { EmptyState } from './Trash';
import { lockFolder, removeFolderLock, unlockFolder } from '../../lib/folderLock';
import { useBrowser } from './useBrowser';
import { PeopleMatches } from '../people/PeopleMatches';
import { PeopleStrip } from '../people/PeopleStrip';

/** Phone Files and Search screens: edge-to-edge gallery, long-press to select, bottom action bar. */
export function MobileDrive({ starred = false }: { starred?: boolean }) {
  const { folderId: param } = useParams();
  const folderId = starred || !param || param === 'root' ? null : param;
  const v = useBrowser(folderId, { starred });
  const setQuery = useUi((s) => s.setQuery);
  const setSort = useUi((s) => s.setSort);
  const [sorting, setSorting] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [folderMenu, setFolderMenu] = useState<DFolder | null>(null);
  const selecting = v.sel.size > 0;

  useEffect(() => {
    if (searchOpen) input.current?.focus();
  }, [searchOpen]);
  // Leaving the screen ends the search.
  useEffect(() => () => setQuery(''), [setQuery]);
  const closeSearch = () => {
    setSearchOpen(false);
    setQuery('');
  };

  const total = v.subFolders.length + v.subFiles.length;
  const title = starred ? 'Starred' : (v.current?.name ?? 'Files');
  const barCls = 'safe-top flex-none';

  return (
    <div className="relative flex h-full flex-col">
      {selecting ? (
        <header className={`${barCls} bg-paper2`}>
          <div className="flex h-14 items-center gap-1 px-2">
            <button className="icon-btn" aria-label="Clear selection" onClick={v.clearSel}>
              <Icon name="close" />
            </button>
            <span className="flex-1 text-lg font-semibold">{v.sel.size} selected</span>
            <button className="btn btn-text text-accent" onClick={v.selectAll}>
              Select all
            </button>
          </div>
        </header>
      ) : searchOpen ? (
        <header className={barCls}>
          <div className="flex items-center gap-1 px-2 pt-2 pb-2">
            <button className="icon-btn" aria-label="Close search" onClick={closeSearch}>
              <Icon name="back" />
            </button>
            <label className="flex h-12 min-w-0 flex-1 items-center gap-3 rounded-2xl bg-search px-4">
              <Icon name="search" size={22} className="text-faint" />
              <input
                ref={input}
                value={v.query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search files and folders"
                aria-label="Search"
                className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-faint"
              />
              {v.query && (
                <button aria-label="Clear" onClick={() => setQuery('')}>
                  <Icon name="close" size={20} className="text-faint" />
                </button>
              )}
            </label>
          </div>
        </header>
      ) : (
        <header className={barCls}>
          <div className="flex h-14 items-center gap-1 px-2">
            {v.current ? (
              <button
                className="icon-btn"
                aria-label="Back"
                onClick={() => v.nav(v.current!.parentId ? `/f/${v.current!.parentId}` : '/f/root')}
              >
                <Icon name="back" />
              </button>
            ) : null}
            <h1
              className={`min-w-0 flex-1 truncate text-[26px] font-bold tracking-tight ${v.current ? '' : 'pl-3'}`}
            >
              {title}
            </h1>
            <button className="icon-btn" aria-label="Search" onClick={() => setSearchOpen(true)}>
              <Icon name="search" />
            </button>
            <button className="icon-btn" aria-label="Sort" onClick={() => setSorting(true)}>
              <Icon name="sort" />
            </button>
          </div>
        </header>
      )}

      {v.syncing && <div className="h-0.5 flex-none animate-pulse bg-accent" />}

      <div className="min-h-0 flex-1 overflow-auto pb-28" aria-label="Contents">
        <PeopleMatches query={v.query} />
        {!v.current && !starred && !v.query.trim() && !selecting && <PeopleStrip />}
        {v.gated ? (
          <EmptyState icon="lock" title="This folder is locked">
            <p className="mb-5">Enter your master password to open it.</p>
            <button className="btn btn-primary" onClick={() => void unlockFolder(v.gated!)}>
              Unlock folder
            </button>
          </EmptyState>
        ) : v.missing ? (
          <EmptyState icon="folder" title="Folder not found">
            It may have been deleted.
          </EmptyState>
        ) : total === 0 ? (
          v.query.trim() ? (
            <EmptyState icon="search" title="No results">
              Try a different name.
            </EmptyState>
          ) : searchOpen ? (
            <EmptyState icon="search" title="Search your vault">
              Type part of a file or folder name.
            </EmptyState>
          ) : starred ? (
            <EmptyState icon="star" title="No starred files">
              Open a file and tap the star to keep it here.
            </EmptyState>
          ) : v.syncing && !v.loaded ? (
            <div className="flex justify-center p-16">
              <div className="spinner dark" />
            </div>
          ) : (
            <EmptyState icon="cloudUp" title="Nothing here yet">
              Tap the <strong>+</strong> button to upload photos and files. They are encrypted on
              your phone first.
            </EmptyState>
          )
        ) : (
          <>
            {v.subFolders.length > 0 && (
              <section className="px-4 pt-2 pb-4">
                <h2 className="mb-2 text-sm font-semibold text-sub">Folders</h2>
                <div className="grid grid-cols-2 gap-3">
                  {v.subFolders.map((f) => {
                    const s = v.stats.get(f.id);
                    return (
                      <FolderTile
                        key={f.id}
                        folder={f}
                        height={132}
                        count={s?.count ?? 0}
                        cover={s?.cover}
                        closed={f.locked || !!s?.hidden}
                        onMenu={() => setFolderMenu(f)}
                        selected={v.sel.has(f.id)}
                        selecting={selecting}
                        onOpen={() => void v.open({ kind: 'folder', item: f })}
                        onToggle={() => v.toggle(f.id)}
                        onLongPress={() => v.toggle(f.id)}
                      />
                    );
                  })}
                </div>
              </section>
            )}
            {v.groups.map((g, gi) => (
              <section key={g.label ?? gi} className="pb-3">
                {(g.label || v.subFolders.length > 0) && (
                  <h2 className="px-4 pb-1.5 text-sm font-semibold text-sub">
                    {g.label ?? 'Files'}
                  </h2>
                )}
                <div className="grid grid-cols-3 gap-1 px-3">
                  {g.files.map((f) => (
                    <FileTile
                      key={f.id}
                      file={f}
                      radius="rounded-[14px]"
                      selected={v.sel.has(f.id)}
                      selecting={selecting}
                      onOpen={() => void v.open({ kind: 'file', item: f })}
                      onToggle={() => v.toggle(f.id)}
                      onLongPress={() => v.toggle(f.id)}
                    />
                  ))}
                </div>
              </section>
            ))}
          </>
        )}
      </div>

      {selecting && (
        <div className="safe-bottom fixed inset-x-0 bottom-0 z-40 flex border-t border-stroke bg-paper2">
          {v.selected.some((e) => e.kind === 'file') && (
            <Action icon="star" label="Star" onClick={() => void v.star(v.selected)} />
          )}
          <Action icon="download" label="Download" onClick={() => void v.download(v.selected)} />
          {canSendCopy && v.selected.some((e) => e.kind === 'file') && (
            <Action
              icon="share"
              label="Send"
              onClick={() =>
                void sendCopies(v.selected.flatMap((e) => (e.kind === 'file' ? [e.item] : [])))
              }
            />
          )}
          <Action
            icon="link"
            label="Link"
            onClick={() => v.setSharing(v.selected.length === 1 ? v.selected[0]! : v.selected)}
          />
          {v.selected.length === 1 && (
            <Action icon="edit" label="Rename" onClick={() => void v.rename(v.selected[0]!)} />
          )}
          <Action icon="move" label="Move" onClick={() => v.setMoving(v.selected)} />
          <Action icon="trash" label="Delete" danger onClick={() => void v.trash(v.selected)} />
        </div>
      )}

      {sorting && (
        <Sheet title="Sort files by" onClose={() => setSorting(false)}>
          {(Object.keys(SORT_LABEL) as SortMode[]).map((k) => (
            <SheetItem
              key={k}
              label={SORT_LABEL[k]}
              active={v.sort === k}
              onClick={() => {
                setSort(k);
                setSorting(false);
              }}
            />
          ))}
        </Sheet>
      )}
      {folderMenu && (
        <Sheet title={folderMenu.name} onClose={() => setFolderMenu(null)}>
          {(
            [
              ['folder', 'Open', () => void v.open({ kind: 'folder', item: folderMenu })],
              [
                'download',
                'Download',
                () => void v.download([{ kind: 'folder', item: folderMenu }]),
              ],
              ['link', 'Share link', () => v.setSharing({ kind: 'folder', item: folderMenu })],
              ['edit', 'Rename', () => void v.rename({ kind: 'folder', item: folderMenu })],
              ['move', 'Move to…', () => v.setMoving([{ kind: 'folder', item: folderMenu }])],
            ] as const
          ).map(([icon, label, run]) => (
            <SheetItem
              key={label}
              icon={icon}
              label={label}
              onClick={() => {
                setFolderMenu(null);
                run();
              }}
            />
          ))}
          <SheetItem
            icon="lock"
            label={folderMenu.locked ? 'Remove lock' : 'Lock folder'}
            onClick={() => {
              const f = folderMenu;
              setFolderMenu(null);
              void (f.locked ? removeFolderLock(f) : lockFolder(f));
            }}
          />
          <SheetItem
            icon="trash"
            label="Move to trash"
            danger
            onClick={() => {
              const f = folderMenu;
              setFolderMenu(null);
              void v.trash([{ kind: 'folder', item: f }]);
            }}
          />
        </Sheet>
      )}
      {v.moving && (
        <MoveSheet
          excludeIds={v.moving.filter((e) => e.kind === 'folder').map((e) => e.item.id)}
          onClose={() => v.setMoving(null)}
          onPick={v.moveTo}
        />
      )}
      {v.sharing && <ShareFor target={v.sharing} onClose={() => v.setSharing(null)} />}
      {v.previewFile && (
        <MobileViewer
          files={v.subFiles.some((f) => f.id === v.previewFile!.id) ? v.subFiles : [v.previewFile]}
          id={v.previewFile.id}
          onChange={(id) => v.setPreview(id, true)}
          onClose={v.closePreview}
          onRename={(f) => void v.rename({ kind: 'file', item: f })}
          onMove={(f) => v.setMoving([{ kind: 'file', item: f }])}
          onShare={(f) => v.setSharing({ kind: 'file', item: f })}
        />
      )}
    </div>
  );
}

function Action({
  icon,
  label,
  onClick,
  danger,
}: {
  icon: 'download' | 'edit' | 'move' | 'trash' | 'star' | 'link' | 'share';
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex h-16 flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium ${danger ? 'text-danger' : ''}`}
    >
      <Icon name={icon} size={24} />
      {label}
    </button>
  );
}
