import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/icons';
import { askConfirm } from '../../components/dialogs';
import { trashFile } from '../../lib/drive/actions';
import type { DFile } from '../../lib/drive/store';
import { prefetch } from '../../lib/preview';
import { downloadToDevice } from '../../lib/transfers';
import { PreviewContent } from './Preview';

/** Full-screen phone viewer: finger-following swipe between files, swipe down to close, tap for chrome. */
export function MobileViewer({
  files,
  id,
  onChange,
  onClose,
}: {
  files: DFile[];
  id: string;
  onChange: (id: string) => void;
  onClose: () => void;
}) {
  const index = files.findIndex((f) => f.id === id);
  const file = files[index];
  const [dir, setDir] = useState<'next' | 'prev'>('next');
  const [chrome, setChrome] = useState(true);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const start = useRef<{ x: number; y: number; axis: 'x' | 'y' | null } | null>(null);

  const go = useCallback(
    (delta: number) => {
      const next = files[index + delta];
      if (!next) return;
      setDir(delta > 0 ? 'next' : 'prev');
      onChange(next.id);
    },
    [files, index, onChange],
  );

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

  return (
    <div
      className="fade-in fixed inset-0 z-50 flex flex-col bg-black text-white"
      style={{ backgroundColor: `rgb(0 0 0 / ${fade})` }}
      role="dialog"
      aria-modal="true"
      aria-label={`Viewing ${file.name}`}
    >
      <div
        className={`safe-top absolute inset-x-0 top-0 z-10 bg-gradient-to-b from-black/70 to-transparent transition-opacity ${chrome && !dragged ? '' : 'pointer-events-none opacity-0'}`}
      >
        <div className="flex h-14 items-center gap-1 px-2">
          <button className="icon-btn !text-white" aria-label="Close" onClick={onClose}>
            <Icon name="back" />
          </button>
          <div className="min-w-0 flex-1 px-1">
            <div className="truncate text-[15px] font-semibold">{file.name}</div>
            <div className="text-xs text-white/60">
              {index + 1} of {files.length}
            </div>
          </div>
        </div>
      </div>

      <div
        className="relative flex min-h-0 flex-1 touch-pan-y items-center justify-center overflow-hidden"
        onTouchStart={(e) => {
          const t = e.touches[0]!;
          start.current = { x: t.clientX, y: t.clientY, axis: null };
        }}
        onTouchMove={(e) => {
          const s = start.current;
          if (!s) return;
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
          className={`${drag ? '' : dir === 'next' ? 'slide-next' : 'slide-prev'} flex h-full w-full items-center justify-center px-1`}
          style={{
            transform: drag
              ? `translate(${drag.x}px, ${drag.y}px) scale(${drag.y ? fade * 0.15 + 0.85 : 1})`
              : undefined,
            transition: drag ? 'none' : 'transform 0.2s',
          }}
        >
          <PreviewContent file={file} zoom={1} onZoomToggle={() => setChrome((c) => !c)} />
        </div>
      </div>

      <div
        className={`safe-bottom absolute inset-x-0 bottom-0 z-10 flex bg-gradient-to-t from-black/80 to-transparent pt-6 transition-opacity ${chrome && !dragged ? '' : 'pointer-events-none opacity-0'}`}
      >
        {(
          [
            ['download', 'Download', () => void downloadToDevice(file)],
            ['trash', 'Delete', () => void remove()],
          ] as const
        ).map(([icon, label, fn]) => (
          <button
            key={label}
            onClick={fn}
            className="flex h-16 flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium"
          >
            <Icon name={icon} size={24} />
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
