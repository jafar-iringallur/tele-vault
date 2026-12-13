import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { askText } from '../../components/dialogs';
import { Icon } from '../../components/icons';
import { Menu, type MenuItem } from '../../components/Menu';
import { FileTile, FolderTile } from '../../components/Tiles';
import { createFolder } from '../../lib/drive/actions';
import { syncNow } from '../../lib/drive/store';
import { enqueueUploads } from '../../lib/transfers';
import { SORT_LABEL, useUi, type SortMode } from '../../lib/ui';
import { ShareFor } from '../share/ShareDialog';
import { MoveDialog } from './MoveDialog';
import { lockFolder, removeFolderLock, unlockFolder } from '../../lib/folderLock';
import { Preview } from './Preview';
import { EmptyState } from './Trash';
import { useBrowser, type Entry } from './useBrowser';
import { PeopleMatches } from '../people/PeopleMatches';
import { PeopleStrip } from '../people/PeopleStrip';

export function DesktopDrive({ starred = false }: { starred?: boolean }) {
  const { folderId: param } = useParams();
  const folderId = starred || !param || param === 'root' ? null : param;
  // While a query is typed the search results replace the folder view.
  const v = useBrowser(folderId, { starred });
  const setSort = useUi((s) => s.setSort);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [dragging, setDragging] = useState(false);

  const selecting = v.sel.size > 0;

  const itemsFor = (list: Entry[]): MenuItem[] => {
    const one = list.length === 1 ? list[0]! : null;
    const items: MenuItem[] = [];
    if (one)
      items.push({
        label: one.kind === 'folder' ? 'Open' : 'Preview',
        icon: one.kind === 'folder' ? 'folder' : 'search',
        onClick: () => void v.open(one),
      });
    if (list.some((e) => e.kind === 'file')) {
      const all = list.filter((e) => e.kind === 'file').every((e) => e.item.favorite);
      items.push({
        label: all ? 'Remove from starred' : 'Add to starred',
        icon: all ? 'starOutline' : 'star',
        onClick: () => void v.star(list),
      });
    }
    items.push({ label: 'Download', icon: 'download', onClick: () => void v.download(list) });
    items.push({ label: 'Share', icon: 'link', onClick: () => v.setSharing(one ?? list) });
    if (one?.kind === 'folder')
      items.push(
        one.item.locked
          ? { label: 'Remove lock', icon: 'lock', onClick: () => void removeFolderLock(one.item) }
          : { label: 'Lock folder', icon: 'lock', onClick: () => void lockFolder(one.item) },
      );
    if (one) items.push({ label: 'Rename', icon: 'edit', onClick: () => void v.rename(one) });
    items.push({ label: 'Move to…', icon: 'move', onClick: () => v.setMoving(list) });
    items.push({
      label: 'Move to trash',
      icon: 'trash',
      dividerBefore: true,
      danger: true,
      onClick: () => void v.trash(list),
    });
    return items;
  };
  const context = (e: Entry) => (ev: React.MouseEvent) => {
    ev.preventDefault();
    const list = v.sel.has(e.item.id) ? v.selected : [e];
    if (!v.sel.has(e.item.id)) v.setSel(new Set([e.item.id]));
    setMenu({ x: ev.clientX, y: ev.clientY, items: itemsFor(list) });
  };

  const newFolder = async () => {
    const name = await askText({
      title: 'New folder',
      label: 'Folder name',
      initial: 'Untitled folder',
      confirm: 'Create',
    });
    if (name) await createFolder(folderId, name);
  };

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (v.previewId || menu || v.moving) return;
      const tag = (ev.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (ev.key === 'Escape') v.clearSel();
      else if ((ev.key === 'Delete' || ev.key === 'Backspace') && v.selected.length)
        void v.trash(v.selected);
      else if ((ev.metaKey || ev.ctrlKey) && ev.key === 'a') {
        ev.preventDefault();
        v.selectAll();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const total = v.subFolders.length + v.subFiles.length;
  const title = v.query.trim()
    ? `Results for “${v.query.trim()}”`
    : starred
      ? 'Starred'
      : (v.current?.name ?? 'All files');

  const bar = 'flex h-14 items-center gap-1 rounded-2xl px-2';
  return (
    <div
      className="relative flex h-full flex-col"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const list = Array.from(e.dataTransfer.files);
        if (list.length) enqueueUploads(list, folderId);
      }}
    >
      <div className="flex-none px-6 pt-1 pb-2">
        {selecting ? (
          <div className={`${bar} bg-accent text-white`}>
            <button
              className="icon-btn !text-white hover:!bg-white/20"
              aria-label="Clear selection"
              onClick={v.clearSel}
            >
              <Icon name="close" size={22} />
            </button>
            <span className="mr-auto ml-1 text-[15px] font-semibold">{v.sel.size} selected</span>
            {v.selected.some((e) => e.kind === 'file') && (
              <button
                className="icon-btn !text-white hover:!bg-white/20"
                title="Star"
                aria-label="Star"
                onClick={() => void v.star(v.selected)}
              >
                <Icon name="star" size={22} />
              </button>
            )}
            {
              <button
                className="icon-btn !text-white hover:!bg-white/20"
                title="Download"
                aria-label="Download"
                onClick={() => void v.download(v.selected)}
              >
                <Icon name="download" size={22} />
              </button>
            }
            <button
              className="icon-btn !text-white hover:!bg-white/20"
              title="Share"
              aria-label="Share"
              onClick={() => v.setSharing(v.selected.length === 1 ? v.selected[0]! : v.selected)}
            >
              <Icon name="link" size={22} />
            </button>
            {v.selected.length === 1 && (
              <button
                className="icon-btn !text-white hover:!bg-white/20"
                title="Rename"
                aria-label="Rename"
                onClick={() => void v.rename(v.selected[0]!)}
              >
                <Icon name="edit" size={22} />
              </button>
            )}
            <button
              className="icon-btn !text-white hover:!bg-white/20"
              title="Move to"
              aria-label="Move to"
              onClick={() => v.setMoving(v.selected)}
            >
              <Icon name="move" size={22} />
            </button>
            <button
              className="icon-btn !text-white hover:!bg-white/20"
              title="Move to trash"
              aria-label="Move to trash"
              onClick={() => void v.trash(v.selected)}
            >
              <Icon name="trash" size={22} />
            </button>
          </div>
        ) : (
          <div className={`${bar} !px-0`}>
            {v.current && (
              <Link
                to={v.current.parentId ? `/f/${v.current.parentId}` : '/f/root'}
                className="icon-btn"
                aria-label="Back"
              >
                <Icon name="back" />
              </Link>
            )}
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-[28px] leading-8 font-bold tracking-tight">{title}</h1>
            </div>
            <button
              className="btn btn-text"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setMenu({
                  x: r.right - 220,
                  y: r.bottom + 4,
                  items: (Object.keys(SORT_LABEL) as SortMode[]).map((k) => ({
                    label: SORT_LABEL[k],
                    icon: v.sort === k ? 'check' : undefined,
                    onClick: () => setSort(k),
                  })),
                });
              }}
            >
              <Icon name="sort" size={20} /> {SORT_LABEL[v.sort]}
            </button>
            {!v.query.trim() && !starred && (
              <button className="btn" onClick={() => void newFolder()}>
                <Icon name="newFolder" size={20} /> New folder
              </button>
            )}
          </div>
        )}
      </div>

      <div
        className="min-h-0 flex-1 overflow-auto px-6 pb-10"
        aria-label="Folder contents"
        onClick={(e) => e.target === e.currentTarget && v.clearSel()}
      >
        <PeopleMatches query={v.query} />
        {!v.current && !starred && !v.query.trim() && <PeopleStrip compact />}
        {v.gated ? (
          <EmptyState icon="lock" title="This folder is locked">
            <p className="mb-5">Enter your master password to open it.</p>
            <button className="btn btn-primary" onClick={() => void unlockFolder(v.gated!)}>
              Unlock folder
            </button>
          </EmptyState>
        ) : v.missing ? (
          <EmptyState icon="folder" title="This folder does not exist">
            It may have been deleted.{' '}
            <Link to="/f/root" className="text-accent">
              Go to All files
            </Link>
          </EmptyState>
        ) : total === 0 ? (
          v.query.trim() ? (
            <EmptyState icon="search" title="No results">
              Try a different name.
            </EmptyState>
          ) : v.syncing && !v.loaded ? (
            <div className="flex justify-center p-16">
              <div className="spinner dark" />
            </div>
          ) : starred ? (
            <EmptyState icon="star" title="No starred files">
              Open a file and tap the star, or right-click a file and choose Add to starred.
            </EmptyState>
          ) : (
            <EmptyState icon="cloudUp" title="Nothing here yet">
              Drop files anywhere on this page, or press <strong>Upload</strong>. Everything is
              encrypted before it leaves your device.
            </EmptyState>
          )
        ) : (
          <>
            {v.subFolders.length > 0 && (
              <section className="mb-6">
                <h2 className="mb-3 text-[15px] font-semibold text-sub">Folders</h2>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3">
                  {v.subFolders.map((f) => {
                    const s = v.stats.get(f.id);
                    const e: Entry = { kind: 'folder', item: f };
                    return (
                      <FolderTile
                        key={f.id}
                        folder={f}
                        count={s?.count ?? 0}
                        cover={s?.cover}
                        closed={f.locked || !!s?.hidden}
                        selected={v.sel.has(f.id)}
                        selecting={selecting}
                        onOpen={() => void v.open(e)}
                        onToggle={() => v.toggle(f.id)}
                        onContext={context(e)}
                        onMenu={(r) => {
                          setMenu({ x: r.right - 224, y: r.bottom + 4, items: itemsFor([e]) });
                        }}
                      />
                    );
                  })}
                </div>
              </section>
            )}
            {v.groups.map((g, gi) => (
              <section key={g.label ?? gi} className="mb-5">
                {(g.label || v.subFolders.length > 0) && (
                  <h2 className="mb-2 text-[15px] font-semibold text-sub">{g.label ?? 'Files'}</h2>
                )}
                <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-2">
                  {g.files.map((f) => {
                    const e: Entry = { kind: 'file', item: f };
                    return (
                      <FileTile
                        key={f.id}
                        file={f}
                        selected={v.sel.has(f.id)}
                        selecting={selecting}
                        onOpen={() => void v.open(e)}
                        onToggle={() => v.toggle(f.id)}
                        onContext={context(e)}
                      />
                    );
                  })}
                </div>
              </section>
            ))}
          </>
        )}
      </div>

      {v.syncing && v.loaded && (
        <div className="pointer-events-none absolute right-6 bottom-4 rounded-full bg-paper2 px-3 py-1 text-xs text-sub shadow-[var(--shadow-menu)]">
          Syncing…
        </div>
      )}
      {dragging && (
        <div className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-3xl border-2 border-dashed border-accent bg-accentsoft backdrop-blur-sm">
          <div className="flex flex-col items-center gap-2 text-accent">
            <Icon name="cloudUp" size={56} />
            <span className="text-lg font-semibold">Drop files to upload</span>
          </div>
        </div>
      )}

      {menu && <Menu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
      {v.moving && (
        <MoveDialog
          excludeIds={v.moving.filter((e) => e.kind === 'folder').map((e) => e.item.id)}
          onClose={() => v.setMoving(null)}
          onPick={v.moveTo}
        />
      )}
      {v.sharing && <ShareFor target={v.sharing} onClose={() => v.setSharing(null)} />}
      {v.previewFile && (
        <Preview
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

export { syncNow };
