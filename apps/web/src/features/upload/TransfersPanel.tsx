import { useEffect, useState } from 'react';
import { Icon } from '../../components/icons';
import { formatBytes } from '../../lib/format';
import { useFlood } from '../../lib/telegram/retry';
import { cancelTransfer, clearFinished, useTransfers } from '../../lib/transfers';

/** Bottom-right transfer list in the style of Drive's upload box. */
export function TransfersPanel() {
  const items = useTransfers((s) => s.items);
  const until = useFlood((s) => s.until);
  const [now, setNow] = useState(Date.now());
  const [open, setOpen] = useState(true);

  useEffect(() => {
    if (!until) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [until]);

  if (items.length === 0 && !until) return null;
  const active = items.filter((t) => t.status === 'queued' || t.status === 'running').length;
  const failed = items.filter((t) => t.status === 'error').length;
  const title =
    active > 0
      ? `${active} transfer${active > 1 ? 's' : ''} in progress`
      : failed
        ? `${failed} failed`
        : `${items.length} transfer${items.length > 1 ? 's' : ''} complete`;

  return (
    <aside
      className="fixed inset-x-3 bottom-[calc(80px+env(safe-area-inset-bottom))] z-40 overflow-hidden rounded-2xl bg-paper2 shadow-[var(--shadow-menu)] md:inset-x-auto md:right-5 md:bottom-5 md:w-[380px]"
      aria-label="Transfers"
    >
      <header className="flex h-12 items-center gap-1 pr-1 pl-4">
        <span className="flex-1 truncate text-sm font-medium">{title}</span>
        <button
          className="icon-btn"
          aria-label={open ? 'Collapse' : 'Expand'}
          onClick={() => setOpen(!open)}
        >
          <span className={open ? '' : 'rotate-180'}>
            <Icon name="down" size={24} />
          </span>
        </button>
        <button
          className="icon-btn"
          aria-label="Close transfers"
          onClick={clearFinished}
          title="Clear finished"
        >
          <Icon name="close" size={20} />
        </button>
      </header>
      {until && (
        <p className="bg-accentsoft px-4 py-2 text-xs">
          Telegram asked us to slow down. Resuming in {Math.max(0, Math.ceil((until - now) / 1000))}
          s…
        </p>
      )}
      {active > 0 && (
        <p className="px-4 pb-2 text-xs text-sub">
          Keep TeleVault open until this finishes. The screen stays on meanwhile.
        </p>
      )}
      {open && (
        <ul className="max-h-72 overflow-auto">
          {items.map((t) => (
            <li key={t.id} className="flex items-center gap-3 border-t border-stroke px-4 py-2">
              <Icon
                name={t.kind === 'upload' ? 'upload' : 'download'}
                size={20}
                className="flex-none text-sub"
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm">{t.name}</div>
                {t.status === 'running' || t.status === 'queued' ? (
                  <>
                    <div className="bar my-1">
                      <div
                        style={{ width: `${t.size ? Math.min(100, (t.done / t.size) * 100) : 0}%` }}
                      />
                    </div>
                    <div className="text-sub text-xs">
                      {t.status === 'queued'
                        ? 'Waiting…'
                        : `${formatBytes(t.done)} of ${formatBytes(t.size)}`}
                    </div>
                  </>
                ) : (
                  <div className={`text-xs ${t.status === 'error' ? 'text-danger' : 'text-sub'}`}>
                    {t.status === 'error'
                      ? t.error
                      : t.status === 'skipped'
                        ? 'Already in your vault'
                        : t.status === 'cancelled'
                          ? 'Cancelled'
                          : t.kind === 'upload'
                            ? 'Uploaded'
                            : 'Downloaded'}
                  </div>
                )}
              </div>
              {t.status === 'done' && <Icon name="check" size={20} color="var(--success)" />}
              {(t.status === 'running' || t.status === 'queued') && (
                <button
                  className="icon-btn !h-8 !w-8"
                  aria-label={`Cancel ${t.name}`}
                  onClick={() => cancelTransfer(t.id)}
                >
                  <Icon name="close" size={18} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
