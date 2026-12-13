import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon, type IconName } from './icons';

export interface MenuItem {
  label: string;
  icon?: IconName;
  onClick: () => void;
  danger?: boolean;
  dividerBefore?: boolean;
}

/** A popup menu at fixed screen coordinates (right-click, "⋮" button, or the New button). */
export function Menu({
  x,
  y,
  items,
  onClose,
}: {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)),
    });
  }, [x, y]);

  useEffect(() => {
    const off = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e instanceof MouseEvent && ref.current?.contains(e.target as Node)) return;
      onClose();
    };
    window.addEventListener('mousedown', off);
    window.addEventListener('keydown', off);
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('mousedown', off);
      window.removeEventListener('keydown', off);
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      role="menu"
      style={pos}
      className="pop fixed z-[60] min-w-60 rounded-3xl border border-stroke-faint bg-paper2 p-2 text-ink shadow-[var(--shadow-menu)]"
    >
      {items.map((it) => (
        <div key={it.label}>
          {it.dividerBefore && <hr className="border-line my-2" />}
          <button
            role="menuitem"
            className={`flex h-11 w-full items-center gap-3.5 rounded-2xl px-3.5 text-left text-sm font-medium hover:bg-fill-hover ${it.danger ? 'text-danger' : ''}`}
            onClick={() => {
              onClose();
              it.onClick();
            }}
          >
            {it.icon && <Icon name={it.icon} size={20} className={it.danger ? '' : 'text-sub'} />}
            {it.label}
          </button>
        </div>
      ))}
    </div>
  );
}
