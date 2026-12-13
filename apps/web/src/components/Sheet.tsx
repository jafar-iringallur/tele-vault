import { useEffect } from 'react';
import { Icon, type IconName } from './icons';

/** Bottom sheet for phones: scrim, drag handle, slides up. */
export function Sheet({
  title,
  onClose,
  children,
}: {
  title?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      className="fade-in fixed inset-0 z-[55] flex items-end bg-[var(--scrim)]"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title ?? 'Actions'}
        className="sheet-up safe-bottom flex max-h-[85vh] w-full flex-col rounded-t-[32px] border-t border-stroke-faint bg-paper px-4 text-ink pt-3 pb-4"
      >
        <div className="mx-auto mb-3 h-1 w-10 flex-none rounded-full bg-fill-muted" />
        {title && <h2 className="mb-2 truncate px-2 text-lg font-semibold">{title}</h2>}
        <div className="min-h-0 flex-1 overflow-auto">{children}</div>
      </div>
    </div>
  );
}

export function SheetItem({
  icon,
  label,
  onClick,
  danger,
  active,
}: {
  icon?: IconName;
  label: string;
  onClick: () => void;
  danger?: boolean;
  active?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex h-14 w-full items-center gap-4 rounded-full px-4 text-left text-base font-medium active:bg-fill-hover ${danger ? 'text-danger' : ''}`}
    >
      {icon && <Icon name={icon} size={24} className={danger ? '' : 'text-sub'} />}
      <span className="flex-1">{label}</span>
      {active && <Icon name="check" size={22} className="text-accent" />}
    </button>
  );
}
