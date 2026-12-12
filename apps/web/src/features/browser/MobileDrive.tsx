import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Icon } from '../../components/icons';
import { Sheet, SheetItem } from '../../components/Sheet';
import { FileTile, FolderTile } from '../../components/Tiles';
import { SORT_LABEL, useUi, type SortMode } from '../../lib/ui';
import { MoveSheet } from './MoveDialog';
import { MobileViewer } from './MobileViewer';
import { EmptyState } from './Trash';
import { useBrowser } from './useBrowser';

/** Phone Files and Search screens: edge-to-edge gallery, long-press to select, bottom action bar. */
export function MobileDrive({ search = false }: { search?: boolean }) {
  const { folderId: param } = useParams();
  const folderId = search || !param || param === 'root' ? null : param;
  const v = useBrowser(folderId, { search });
  const setQuery = useUi((s) => s.setQuery);
  const setSort = useUi((s) => s.setSort);
  const [sorting, setSorting] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const selecting = v.sel.size > 0;

  useEffect(() => {
    if (search) input.current?.focus();
    return () => {
      if (search) setQuery('');
    };
  }, [search, setQuery]);

  const total = v.subFolders.length + v.subFiles.length;
  const title = v.current?.name ?? 'Files';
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
      ) : search ? (
        <header className={barCls}>
          <div className="px-4 pt-3 pb-2">
            <label className="flex h-12 items-center gap-3 rounded-2xl bg-search px-4">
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
            <button className="icon-btn" aria-label="Sort" onClick={() => setSorting(true)}>
              <Icon name="sort" />
            </button>
          </div>
        </header>
      )}

      {v.syncing && <div className="h-0.5 flex-none animate-pulse bg-accent" />}

      <div className="min-h-0 flex-1 overflow-auto pb-28" aria-label="Contents">
        {v.missing ? (
          <EmptyState icon="folder" title="Folder not found">
            It may have been deleted.
          </EmptyState>
        ) : total === 0 ? (
          search ? (
            <EmptyState icon="search" title={v.query.trim() ? 'No results' : 'Search your vault'}>
              {v.query.trim() ? 'Try a different name.' : 'Type part of a file or folder name.'}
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
                        selected={v.sel.has(f.id)}
                        selecting={selecting}
                        onOpen={() => v.open({ kind: 'folder', item: f })}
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
                <div className="grid grid-cols-3 gap-0.5">
                  {g.files.map((f) => (
                    <FileTile
                      key={f.id}
                      file={f}
                      radius="rounded-none"
                      selected={v.sel.has(f.id)}
                      selecting={selecting}
                      onOpen={() => v.open({ kind: 'file', item: f })}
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
            <Action icon="download" label="Download" onClick={() => void v.download(v.selected)} />
          )}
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
      {v.moving && (
        <MoveSheet
          excludeIds={v.moving.filter((e) => e.kind === 'folder').map((e) => e.item.id)}
          onClose={() => v.setMoving(null)}
          onPick={v.moveTo}
        />
      )}
      {v.previewFile && (
        <MobileViewer
          files={v.subFiles.some((f) => f.id === v.previewFile!.id) ? v.subFiles : [v.previewFile]}
          id={v.previewFile.id}
          onChange={(id) => v.setPreview(id, true)}
          onClose={v.closePreview}
          onRename={(f) => void v.rename({ kind: 'file', item: f })}
          onMove={(f) => v.setMoving([{ kind: 'file', item: f }])}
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
  icon: 'download' | 'edit' | 'move' | 'trash';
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
