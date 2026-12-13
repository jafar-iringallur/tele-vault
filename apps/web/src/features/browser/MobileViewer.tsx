import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { askConfirm } from '../../components/dialogs';
import { Icon } from '../../components/icons';
import { Sheet, SheetItem } from '../../components/Sheet';
import { setStarred, trashFile } from '../../lib/drive/actions';
import type { DFile } from '../../lib/drive/store';
import { prefetch } from '../../lib/preview';
import { canSendCopy, downloadToDevice, sendCopies } from '../../lib/transfers';
import { usePhotoPeople } from '../people/PhotoPeople';
import { MediaStage } from './MediaStage';

/**
 * Full-screen phone viewer. Pinch or double-tap to zoom and drag to pan; at normal size a
 * horizontal swipe changes file and a swipe down closes. Tap toggles the bars; ⋮ opens actions.
 */
export function MobileViewer({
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
  const [chrome, setChrome] = useState(true);
  const [actions, setActions] = useState(false);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const zoomed = useRef(false);
  const people = usePhotoPeople(files[files.findIndex((f) => f.id === id)], {
    highlightKey,
    mobile: true,
    onOpenPhoto: (fileId, key) =>
      files.some((f) => f.id === fileId)
        ? onChange(fileId)
        : navigate(`/people/${key}?open=${fileId}`),
    onOpenPerson: (key) => navigate(`/people/${key}`),
  });
  const start = useRef<{ x: number; y: number; axis: 'x' | 'y' | null } | null>(null);

  const go = useCallback(
    (delta: number) => {
      const next = files[index + delta];
      if (!next) return;
      setDir(delta > 0 ? 'next' : 'prev');
      zoomed.current = false;
      onChange(next.id);
    },
    [files, index, onChange],
  );

  // Escape / the Android back button closes the viewer, unless a sheet on top should close first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && document.querySelectorAll('[role="dialog"]').length <= 1) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const t = setTimeout(() => {
      for (const n of [files[index + 1], files[index - 1]]) if (n) prefetch(n);
    }, 300);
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

  const remove = async () => {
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
  };

  const dragged = drag && (Math.abs(drag.x) > 6 || Math.abs(drag.y) > 6);
  const fade = drag ? Math.max(0.4, 1 - Math.max(0, drag.y) / 400) : 1;
  const showBars = chrome && !dragged;

  return (
    <div
      className="fade-in fixed inset-0 z-[45] flex flex-col bg-black text-white"
      style={{ backgroundColor: `rgb(0 0 0 / ${fade})` }}
      role="dialog"
      aria-modal="true"
      aria-label={`Viewing ${file.name}`}
    >
      <div
        className={`safe-top absolute inset-x-0 top-0 z-10 bg-gradient-to-b from-black/75 to-transparent transition-opacity ${showBars ? '' : 'pointer-events-none opacity-0'}`}
      >
        <div className="flex h-14 items-center gap-1 px-2">
          <button
            className="icon-btn !bg-black/35 !text-white backdrop-blur"
            aria-label="Close"
            onClick={onClose}
          >
            <Icon name="back" />
          </button>
          <div className="min-w-0 flex-1 px-1">
            <div className="truncate text-[15px] font-semibold">{file.name}</div>
            <div className="text-xs text-white/60">
              {index + 1} of {files.length}
            </div>
          </div>
          <button
            className={`icon-btn !bg-black/35 !text-white backdrop-blur ${file.favorite ? '!text-amber-300' : ''}`}
            aria-label={file.favorite ? 'Remove from starred' : 'Add to starred'}
            aria-pressed={file.favorite}
            onClick={() => void setStarred([file.id], !file.favorite)}
          >
            <Icon name={file.favorite ? 'star' : 'starOutline'} />
          </button>
          <button
            className="icon-btn !bg-black/35 !text-white backdrop-blur"
            aria-label="More actions"
            onClick={() => setActions(true)}
          >
            <Icon name="more" />
          </button>
        </div>
      </div>

      <div
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
        onTouchStart={(e) => {
          const t = e.touches[0]!;
          const blocked =
            e.touches.length > 1 ||
            zoomed.current ||
            (e.target as HTMLElement).closest('[data-no-swipe]');
          start.current = blocked ? null : { x: t.clientX, y: t.clientY, axis: null };
          if (e.touches.length > 1) setDrag(null);
        }}
        onTouchMove={(e) => {
          const s = start.current;
          if (!s || e.touches.length > 1 || zoomed.current) return;
          const t = e.touches[0]!;
          const dx = t.clientX - s.x;
          const dy = t.clientY - s.y;
          if (!s.axis && (Math.abs(dx) > 10 || Math.abs(dy) > 10))
            s.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
          if (s.axis === 'x') setDrag({ x: dx, y: 0 });
          else if (s.axis === 'y' && dy > 0) setDrag({ x: 0, y: dy });
        }}
        onTouchEnd={() => {
          const d = drag;
          start.current = null;
          setDrag(null);
          if (!d) return;
          if (d.y > 120) onClose();
          else if (d.x < -80) go(1);
          else if (d.x > 80) go(-1);
        }}
      >
        <div
          key={file.id}
          className={`${drag ? '' : dir === 'next' ? 'slide-next' : 'slide-prev'} flex h-full w-full items-center justify-center`}
          style={{
            transform: drag
              ? `translate(${drag.x}px, ${drag.y}px) scale(${drag.y ? fade * 0.15 + 0.85 : 1})`
              : undefined,
            transition: drag ? 'none' : 'transform 0.2s',
          }}
        >
          <MediaStage
            file={file}
            mobile
            overlay={people.overlay}
            onScale={(s) => {
              zoomed.current = s > 1.02;
              if (zoomed.current) setChrome(false);
            }}
            onTap={() => setChrome((c) => !c)}
          />
        </div>
      </div>

      {people.panel}

      {actions && (
        <Sheet title={file.name} onClose={() => setActions(false)}>
          {people.actions.map((a) => (
            <SheetItem
              key={a.label}
              icon={a.icon}
              label={a.label}
              onClick={() => {
                setActions(false);
                a.onClick();
              }}
            />
          ))}
          <SheetItem
            icon="download"
            label="Download"
            onClick={() => {
              setActions(false);
              void downloadToDevice(file);
            }}
          />
          {canSendCopy && (
            <SheetItem
              icon="share"
              label="Send a copy…"
              onClick={() => {
                setActions(false);
                void sendCopies([file]);
              }}
            />
          )}
          <SheetItem
            icon="link"
            label="Share link"
            onClick={() => {
              setActions(false);
              onShare(file);
            }}
          />
          <SheetItem
            icon="edit"
            label="Rename"
            onClick={() => {
              setActions(false);
              onRename(file);
            }}
          />
          <SheetItem
            icon="move"
            label="Move to…"
            onClick={() => {
              setActions(false);
              onMove(file);
            }}
          />
          <SheetItem
            icon="trash"
            label="Move to trash"
            danger
            onClick={() => {
              setActions(false);
              void remove();
            }}
          />
        </Sheet>
      )}
    </div>
  );
}
