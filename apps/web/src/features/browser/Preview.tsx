import { useCallback, useEffect, useRef, useState } from 'react';
import { askConfirm } from '../../components/dialogs';
import { FileIcon, Icon } from '../../components/icons';
import type { ZoomHandle } from '../../components/media/ZoomableImage';
import { Menu, type MenuItem } from '../../components/Menu';
import { setStarred, trashFile } from '../../lib/drive/actions';
import type { DFile } from '../../lib/drive/store';
import { formatBytes } from '../../lib/format';
import { prefetch } from '../../lib/preview';
import { downloadToDevice } from '../../lib/transfers';
import { useNavigate } from 'react-router-dom';
import { usePhotoPeople } from '../people/PhotoPeople';
import { MediaStage } from './MediaStage';

const btn = 'icon-btn !text-white hover:!bg-white/15';

/** Full-screen desktop viewer: zoom and pan, video player, previous/next, and a ⋮ actions menu. */
export function Preview({
  files,
  id,
  onChange,
  onClose,
  onRename,
  onMove,
  onShare,
  highlightKey,
}: {
  files: DFile[];
  id: string;
  onChange: (id: string) => void;
  onClose: () => void;
  onRename: (file: DFile) => void;
  onMove: (file: DFile) => void;
  onShare: (file: DFile) => void;
  /** Show this person's faces on each photo (opened from their page). */
  highlightKey?: string;
}) {
  const navigate = useNavigate();
  const index = files.findIndex((f) => f.id === id);
  const file = files[index];
  const [dir, setDir] = useState<'next' | 'prev'>('next');
  const [scale, setScale] = useState(1);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const zoom = useRef<ZoomHandle>(null);
  const people = usePhotoPeople(files[files.findIndex((f) => f.id === id)], {
    highlightKey,
    mobile: false,
    onOpenPhoto: (fileId, key) =>
      files.some((f) => f.id === fileId)
        ? onChange(fileId)
        : navigate(`/people/${key}?open=${fileId}`),
    onOpenPerson: (key) => navigate(`/people/${key}`),
  });

  const go = useCallback(
    (delta: number) => {
      const next = files[index + delta];
      if (!next) return;
      setDir(delta > 0 ? 'next' : 'prev');
      setScale(1);
      onChange(next.id);
    },
    [files, index, onChange],
  );

  const remove = useCallback(async () => {
    if (!file) return;
    const ok = await askConfirm({
      title: 'Move to trash?',
      message: `“${file.name}” will be moved to the trash.`,
      confirm: 'Move to trash',
      danger: true,
    });
    if (!ok) return;
    const fallback = files[index + 1] ?? files[index - 1];
    await trashFile(file.id);
    if (fallback) onChange(fallback.id);
    else onClose();
  }, [file, files, index, onChange, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName)) return;
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === '+' || e.key === '=') zoom.current?.zoomIn();
      else if (e.key === '-') zoom.current?.zoomOut();
      else if (e.key === '0') zoom.current?.reset();
      else if (e.key === 'Delete') void remove();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, onClose, remove]);

  // Warm the neighbours so sliding feels instant.
  useEffect(() => {
    const t = setTimeout(() => {
      for (const n of [files[index + 1], files[index - 1]]) if (n) prefetch(n);
    }, 400);
    return () => clearTimeout(t);
  }, [files, index]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  if (!file) return null;
  const isImage = file.kind === 'image';
  const items: MenuItem[] = [
    ...people.actions.map((a) => ({ label: a.label, icon: a.icon, onClick: a.onClick })),
    {
      label: file.favorite ? 'Remove from starred' : 'Add to starred',
      icon: file.favorite ? 'starOutline' : 'star',
      onClick: () => void setStarred([file.id], !file.favorite),
    },
    { label: 'Download', icon: 'download', onClick: () => void downloadToDevice(file) },
    { label: 'Share', icon: 'link', onClick: () => onShare(file) },
    { label: 'Rename', icon: 'edit', onClick: () => onRename(file) },
    { label: 'Move to…', icon: 'move', onClick: () => onMove(file) },
    {
      label: 'Move to trash',
      icon: 'trash',
      danger: true,
      dividerBefore: true,
      onClick: () => void remove(),
    },
  ];

  return (
    <div
      className="fade-in fixed inset-0 z-[45] flex flex-col bg-black text-white"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview of ${file.name}`}
    >
      <div className="flex h-16 flex-none items-center gap-2 px-2 sm:px-4">
        <button className={btn} aria-label="Close preview" title="Close (Esc)" onClick={onClose}>
          <Icon name="back" />
        </button>
        <span className="hidden sm:block">
          <FileIcon kind={file.kind} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-base">{file.name}</div>
          <div className="text-xs text-white/60">
            {index + 1} of {files.length} · {formatBytes(file.sizePlain)}
          </div>
        </div>
        {isImage && (
          <div className="mr-1 flex items-center rounded-full bg-white/10 px-1">
            <button
              className={btn}
              aria-label="Zoom out"
              title="Zoom out (−)"
              onClick={() => zoom.current?.zoomOut()}
              disabled={scale <= 1}
            >
              <Icon name="zoomOut" />
            </button>
            <button
              className="min-w-12 px-1 text-center text-sm tabular-nums hover:text-white/80"
              title="Fit to screen (0)"
              onClick={() => zoom.current?.reset()}
            >
              {Math.round(scale * 100)}%
            </button>
            <button
              className={btn}
              aria-label="Zoom in"
              title="Zoom in (+)"
              onClick={() => zoom.current?.zoomIn()}
            >
              <Icon name="zoomIn" />
            </button>
          </div>
        )}
        <button
          className={`${btn} ${file.favorite ? '!text-amber-300' : ''}`}
          aria-label={file.favorite ? 'Remove from starred' : 'Add to starred'}
          aria-pressed={file.favorite}
          title={file.favorite ? 'Remove from starred' : 'Add to starred'}
          onClick={() => void setStarred([file.id], !file.favorite)}
        >
          <Icon name={file.favorite ? 'star' : 'starOutline'} />
        </button>
        <button
          className={btn}
          aria-label="More actions"
          aria-haspopup="menu"
          title="More actions"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.right - 224, y: r.bottom + 4 });
          }}
        >
          <Icon name="more" />
        </button>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          <div
            key={file.id}
            className={`${dir === 'next' ? 'slide-next' : 'slide-prev'} flex h-full w-full items-center justify-center`}
          >
            <MediaStage
              ref={zoom}
              file={file}
              overlay={people.overlay}
              onScale={setScale}
              onTap={onClose}
            />
          </div>

          {index > 0 && (
            <button
              className="absolute top-1/2 left-3 grid size-12 -translate-y-1/2 place-items-center rounded-full bg-black/50 text-white backdrop-blur hover:bg-black/75"
              aria-label="Previous file"
              title="Previous (←)"
              onClick={() => go(-1)}
            >
              <Icon name="left" size={28} />
            </button>
          )}
          {index < files.length - 1 && (
            <button
              className="absolute top-1/2 right-3 grid size-12 -translate-y-1/2 place-items-center rounded-full bg-black/50 text-white backdrop-blur hover:bg-black/75"
              aria-label="Next file"
              title="Next (→)"
              onClick={() => go(1)}
            >
              <Icon name="right" size={28} />
            </button>
          )}
        </div>
        {people.panel}
      </div>

      {menu && <Menu x={menu.x} y={menu.y} items={items} onClose={() => setMenu(null)} />}
    </div>
  );
}
