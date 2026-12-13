import { useRef, useState } from 'react';
import { Link, NavLink, Outlet, useMatch, useNavigate } from 'react-router-dom';
import { Icon, Logo } from '../../components/icons';
import { KeepUnlocked } from '../../components/KeepUnlocked';
import { ThemePicker } from '../../components/ThemePicker';
import { formatBytes } from '../../lib/format';
import { useSession } from '../../lib/session';
import { enqueueUploads } from '../../lib/transfers';
import { useUi } from '../../lib/ui';
import { useUsage } from '../../lib/usage';

function SideNav({ onNavigate }: { onNavigate?: () => void }) {
  const usage = useUsage();
  return (
    <>
      <div className="mb-3 rounded-2xl bg-accentsoft p-4">
        <div className="text-2xl font-bold">{formatBytes(usage.bytes)}</div>
        <div className="text-sm text-sub">
          {usage.count} file{usage.count === 1 ? '' : 's'}, encrypted in your Telegram channel
        </div>
      </div>
      {(
        [
          ['/f/root', 'photos', 'All files'],
          ['/people', 'people', 'People'],
          ['/starred', 'star', 'Starred'],
          ['/shared', 'link', 'Shared links'],
          ['/trash', 'trash', 'Trash'],
        ] as const
      ).map(([to, icon, label]) => (
        <NavLink
          key={to}
          to={to}
          onClick={() => onNavigate?.()}
          className={({ isActive }) =>
            `flex h-12 items-center gap-4 rounded-full px-5 text-[15px] font-semibold ${isActive ? 'bg-accentsoft text-accent' : 'text-sub hover:bg-fill'}`
          }
        >
          <Icon name={icon} size={22} />
          {label}
        </NavLink>
      ))}
      <div className="mt-auto flex flex-col gap-3">
        <div className="px-1 text-xs font-medium text-faint uppercase">Appearance</div>
        <ThemePicker />
        <KeepUnlocked />
        <button
          className="btn btn-block"
          onClick={() => {
            onNavigate?.();
            useSession.getState().lock();
          }}
        >
          <Icon name="lock" size={20} /> Lock vault
        </button>
      </div>
    </>
  );
}

/** Desktop frame: slim top bar (menu, search, upload) over a full-width gallery, drawer for the rest. */
export function DesktopShell() {
  const nav = useNavigate();
  const match = useMatch('/f/:folderId');
  const folderId =
    !match?.params.folderId || match.params.folderId === 'root' ? null : match.params.folderId;
  const query = useUi((s) => s.query);
  const setQuery = useUi((s) => s.setQuery);
  const drawer = useUi((s) => s.drawerOpen);
  const setDrawer = useUi((s) => s.setDrawerOpen);
  const picker = useRef<HTMLInputElement>(null);
  const [focus, setFocus] = useState(false);

  return (
    <div className="flex h-full">
      <aside className="hidden w-[256px] flex-none flex-col gap-1 border-r border-stroke-faint p-4 lg:flex">
        <Link
          to="/f/root"
          className="mb-4 flex items-center gap-2.5 px-2 pt-1 text-[20px] font-extrabold tracking-tight no-underline"
        >
          <Logo size={32} />
          TeleVault
        </Link>
        <SideNav />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-[72px] flex-none items-center gap-3 px-5">
          <button className="icon-btn lg:!hidden" aria-label="Menu" onClick={() => setDrawer(true)}>
            <Icon name="menu" />
          </button>
          <Link
            to="/f/root"
            className="mr-4 flex items-center gap-2 text-[20px] font-bold tracking-tight no-underline lg:hidden"
          >
            <Logo size={30} />
            TeleVault
          </Link>
          <label
            className={`flex h-12 max-w-2xl flex-1 items-center gap-3 rounded-full bg-search px-5 ${focus ? 'ring-2 ring-accent' : ''}`}
          >
            <Icon name="search" size={22} className="text-faint" />
            <input
              value={query}
              onFocus={() => setFocus(true)}
              onBlur={() => setFocus(false)}
              onChange={(e) => {
                setQuery(e.target.value);
                if (e.target.value && !match) nav('/f/root');
              }}
              onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
              placeholder="Search your files and folders"
              aria-label="Search"
              className="h-full flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
            />
            {query && (
              <button
                className="icon-btn !h-8 !w-8"
                aria-label="Clear search"
                onClick={() => setQuery('')}
              >
                <Icon name="close" size={18} />
              </button>
            )}
          </label>
          <div className="flex-1" />
          <button className="btn btn-primary" onClick={() => picker.current?.click()}>
            <Icon name="cloudUp" size={20} /> Upload
          </button>
        </header>

        <main className="min-h-0 flex-1">
          <Outlet />
        </main>
      </div>

      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) enqueueUploads(Array.from(e.target.files), folderId);
          e.target.value = '';
        }}
      />

      {drawer && (
        <div
          className="fade-in fixed inset-0 z-50 bg-[var(--scrim)]"
          onClick={(e) => e.target === e.currentTarget && setDrawer(false)}
        >
          <aside className="drawer-in flex h-full w-[320px] flex-col gap-1 rounded-r-[28px] bg-paper p-5 shadow-[var(--shadow-paper)]">
            <div className="mb-4 flex items-center justify-between">
              <span className="flex items-center gap-2 text-xl font-bold">
                <Logo size={30} /> TeleVault
              </span>
              <button className="icon-btn" aria-label="Close menu" onClick={() => setDrawer(false)}>
                <Icon name="close" />
              </button>
            </div>
            <SideNav onNavigate={() => setDrawer(false)} />
          </aside>
        </div>
      )}
    </div>
  );
}
