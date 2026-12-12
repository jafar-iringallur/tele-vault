import { useRef } from 'react';
import type { DFile, DFolder } from '../lib/drive/store';
import { FileIcon, Icon } from './icons';
import { Thumb } from './Thumb';

interface TileProps {
  selected: boolean;
  /** True while any selection exists: a tap then toggles instead of opening. */
  selecting: boolean;
  onOpen: () => void;
  onToggle: () => void;
  onContext?: (e: React.MouseEvent) => void;
  /** Phones: press and hold to start selecting. */
  onLongPress?: () => void;
}

/** Click opens, the round check selects, Cmd/Ctrl-click or long press toggles selection. */
function useTile({ selecting, onOpen, onToggle, onLongPress }: TileProps) {
  const timer = useRef<number | undefined>(undefined);
  const fired = useRef(false);
  const start = useRef<{ x: number; y: number } | null>(null);
  const cancel = () => {
    window.clearTimeout(timer.current);
    start.current = null;
  };
  return {
    onClick: (e: React.MouseEvent) => {
      if (fired.current) {
        fired.current = false;
        return;
      }
      if (e.metaKey || e.ctrlKey || e.shiftKey || selecting) onToggle();
      else onOpen();
    },
    onPointerDown: (e: React.PointerEvent) => {
      if (!onLongPress || e.pointerType === 'mouse') return;
      start.current = { x: e.clientX, y: e.clientY };
      timer.current = window.setTimeout(() => {
        fired.current = true;
        navigator.vibrate?.(15);
        onLongPress();
      }, 420);
    },
    onPointerMove: (e: React.PointerEvent) => {
      const s = start.current;
      if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 10) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') onOpen();
      else if (e.key === ' ') {
        e.preventDefault();
        onToggle();
      }
    },
  };
}

const CheckButton = ({ onToggle, label }: { onToggle: () => void; label: string }) => (
  <button
    className="check"
    aria-label={label}
    onClick={(e) => {
      e.stopPropagation();
      onToggle();
    }}
    onPointerDown={(e) => e.stopPropagation()}
  >
    <Icon name="check" size={16} />
  </button>
);

export function FileTile({
  file,
  radius = 'rounded-lg',
  ...p
}: TileProps & { file: DFile; radius?: string }) {
  const h = useTile(p);
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={file.name}
      aria-pressed={p.selected}
      data-selected={p.selected}
      data-selecting={p.selecting}
      className={`tile ${radius}`}
      onContextMenu={p.onContext}
      {...h}
    >
      {file.kind === 'image' || file.kind === 'video' ? (
        <div className="relative h-full w-full">
          <Thumb file={file} />
          {file.kind === 'video' && (
            <span className="pointer-events-none absolute right-2 bottom-2 grid size-7 place-items-center rounded-full bg-black/55 text-white">
              <Icon name="play" size={16} />
            </span>
          )}
        </div>
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-3 text-center">
          <FileIcon kind={file.kind} size={36} />
          <span className="line-clamp-2 text-xs [overflow-wrap:anywhere] text-sub">
            {file.name}
          </span>
        </div>
      )}
      {file.favorite && (
        <span className="pointer-events-none absolute bottom-1.5 left-1.5 text-white drop-shadow">
          <Icon name="star" size={16} />
        </span>
      )}
      <div className="shade" />
      <CheckButton onToggle={p.onToggle} label={`Select ${file.name}`} />
    </div>
  );
}

export function FolderTile({
  folder,
  count,
  cover,
  closed = false,
  height = 148,
  onMenu,
  ...p
}: TileProps & {
  folder: DFolder;
  count: number;
  cover?: DFile;
  /** Locked and not opened: no preview, no item count. */
  closed?: boolean;
  height?: number;
  /** Opens the folder's actions, anchored to the ⋮ button. */
  onMenu?: (anchor: DOMRect) => void;
}) {
  const h = useTile(p);
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`Folder ${folder.name}`}
      aria-pressed={p.selected}
      data-selected={p.selected}
      data-selecting={p.selecting}
      className="tile flex flex-col rounded-2xl !aspect-auto"
      style={{ height }}
      onContextMenu={p.onContext}
      {...h}
    >
      <div className="relative min-h-0 flex-1 overflow-hidden bg-fill">
        {cover && !closed ? (
          <Thumb file={cover} />
        ) : (
          <div className="flex h-full items-center justify-center">
            <Icon name="folder" size={44} className="text-faint" />
            {folder.locked && (
              <span className="absolute right-3 bottom-2 grid size-7 place-items-center rounded-full bg-fill-muted text-sub">
                <Icon name="lock" size={16} />
              </span>
            )}
          </div>
        )}
        <div className="shade" />
      </div>
      <div className="flex-none bg-paper2 px-3 py-2">
        <div className="truncate text-[13px] font-semibold">{folder.name}</div>
        <div className="text-xs text-sub">
          {closed ? 'Locked' : `${count} item${count === 1 ? '' : 's'}`}
        </div>
      </div>
      <CheckButton onToggle={p.onToggle} label={`Select folder ${folder.name}`} />
      {onMenu && (
        <button
          className="more-btn"
          aria-label={`Actions for folder ${folder.name}`}
          aria-haspopup="menu"
          onClick={(e) => {
            e.stopPropagation();
            onMenu(e.currentTarget.getBoundingClientRect());
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <Icon name="more" size={20} />
        </button>
      )}
    </div>
  );
}
