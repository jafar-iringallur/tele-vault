import type { SharePayloadItem } from '@televault/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { FileIcon, Icon, Logo } from '../../components/icons';
import { ApiHttpError } from '../../lib/api/client';
import { formatBytes } from '../../lib/format';
import { imageThumb } from '../../lib/thumbs';
import { describeExpiry } from '../../lib/share';
import {
  asDFile,
  fetchHead,
  itemReader,
  openWithFragment,
  openWithPassword,
  readItemBlob,
  saveItem,
  type Head,
  type Locked,
  type SharedBundle,
} from '../../lib/sharePublic';
import { registerReader } from '../../lib/stream';
import { MediaStage, type Resolver } from '../browser/MediaStage';

const Card = ({ children }: { children: React.ReactNode }) => (
  <main className="flex min-h-full items-center justify-center p-4">
    <div className="w-full max-w-sm rounded-3xl bg-paper2 p-7 shadow-[var(--shadow-paper)]">
      <div className="mb-5 flex items-center gap-2 text-lg font-bold">
        <Logo size={28} /> TeleVault
      </div>
      {children}
    </div>
  </main>
);

const MESSAGE: Record<string, [string, string]> = {
  expired: ['This link has expired', 'Ask the person who shared it to send a new one.'],
  not_found: ['Link not found', 'It may have been deleted, or the address is incomplete.'],
  gone: ['No longer available', 'The shared item was removed.'],
};

function PasswordForm({ info, onOpen }: { info: Locked; onOpen: (b: SharedBundle) => void }) {
  const { id } = useParams();
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      onOpen(await openWithPassword(id!, info, pw));
    } catch (err) {
      setError(
        err instanceof ApiHttpError
          ? err.message
          : 'That password did not open this link. Check it and try again.',
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <h1 className="mb-1 text-xl font-bold">Password needed</h1>
      <p className="mb-4 text-sm text-sub">Enter the password you were given to open this link.</p>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <label className="field">
          <input
            type="password"
            autoFocus
            autoComplete="off"
            placeholder=" "
            aria-label="Link password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
          />
          <span>Password</span>
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn btn-primary" type="submit" disabled={busy || !pw}>
          {busy ? 'Opening…' : 'Open'}
        </button>
      </form>
    </Card>
  );
}

/** One shared file, full screen. */
function Viewer({
  bundle,
  item,
  onClose,
}: {
  bundle: SharedBundle;
  item: SharePayloadItem;
  onClose?: () => void;
}) {
  const [pct, setPct] = useState<number | null>(null);
  const [error, setError] = useState('');
  const file = useMemo(() => asDFile(bundle, item), [bundle, item]);

  const download = async (memory = false) => {
    setError('');
    setPct(0);
    try {
      await saveItem(bundle, item, {
        memory,
        onProgress: (d) => setPct(Math.min(99, Math.round((d / Math.max(1, item.size)) * 100))),
      });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError'))
        setError(e instanceof Error ? e.message : 'Download failed.');
    } finally {
      setPct(null);
    }
  };

  const resolver = useMemo<Resolver>(
    () => ({
      stream: () =>
        registerReader(
          item.id,
          { size: item.size, mime: item.mime, kind: item.kind },
          itemReader(bundle, item),
        ),
      blob: (onProgress) => {
        const ctrl = new AbortController();
        const promise = readItemBlob(bundle, item, onProgress, ctrl.signal).then((b) =>
          URL.createObjectURL(b),
        );
        return {
          promise,
          release: () => {
            ctrl.abort();
            void promise.then((u) => URL.revokeObjectURL(u)).catch(() => undefined);
          },
        };
      },
      download: () => void download(),
    }),
    [bundle, item],
  );

  useEffect(() => {
    if (!onClose) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-black text-white">
      <div className="flex h-16 flex-none items-center gap-2 px-2 sm:px-4">
        {onClose ? (
          <button
            className="icon-btn !text-white hover:!bg-white/15"
            aria-label="Close"
            onClick={onClose}
          >
            <Icon name="back" />
          </button>
        ) : (
          <span className="px-2">
            <Logo size={28} inverted />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-base">{item.name}</div>
          <div className="text-xs text-white/60">
            {formatBytes(item.size)}
            {error ? <span className="text-red-300"> · {error}</span> : null}
          </div>
        </div>
        <button className="btn btn-primary" disabled={pct !== null} onClick={() => void download()}>
          <Icon name="download" size={20} /> {pct === null ? 'Download' : `${pct}%`}
        </button>
      </div>
      <div className="relative min-h-0 flex-1">
        <div className="flex h-full w-full items-center justify-center">
          <MediaStage file={file} resolver={resolver} />
        </div>
      </div>
    </div>
  );
}

// Thumbnails are made in the recipient's browser from the (small enough) image itself, a few at
// a time, because the link carries no thumbnails.
const THUMB_MAX_BYTES = 15 * 1024 * 1024;
let thumbActive = 0;
const thumbQueue: Array<() => void> = [];
const thumbCache = new Map<string, string>();
function withThumbSlot<T>(job: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const run = () => {
      thumbActive++;
      job()
        .then(resolve, reject)
        .finally(() => {
          thumbActive--;
          thumbQueue.shift()?.();
        });
    };
    if (thumbActive < 3) run();
    else thumbQueue.push(run);
  });
}

function SharedTile({
  bundle,
  item,
  selected,
  selecting,
  onOpen,
  onToggle,
}: {
  bundle: SharedBundle;
  item: SharePayloadItem;
  selected: boolean;
  selecting: boolean;
  onOpen: () => void;
  onToggle: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState<string | null>(thumbCache.get(item.id) ?? null);

  useEffect(() => {
    if (url || item.kind !== 'image' || item.size > THUMB_MAX_BYTES || !box.current) return;
    let dead = false;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e?.isIntersecting) return;
        io.disconnect();
        void withThumbSlot(async () => {
          if (dead) return;
          const full = await readItemBlob(bundle, item, () => undefined, undefined);
          const small = await imageThumb(full);
          if (!small || dead) return;
          const u = URL.createObjectURL(small);
          thumbCache.set(item.id, u);
          setUrl(u);
        }).catch(() => undefined);
      },
      { rootMargin: '300px' },
    );
    io.observe(box.current);
    return () => {
      dead = true;
      io.disconnect();
    };
  }, [bundle, item, url]);

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={item.name}
      aria-pressed={selected}
      data-selected={selected}
      data-selecting={selecting}
      className="tile rounded-lg"
      onClick={(e) => (e.metaKey || e.ctrlKey || e.shiftKey || selecting ? onToggle() : onOpen())}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onOpen();
        else if (e.key === ' ') {
          e.preventDefault();
          onToggle();
        }
      }}
    >
      <div ref={box} className="flex h-full w-full items-center justify-center">
        {url ? (
          <img src={url} alt="" draggable={false} className="h-full w-full object-cover" />
        ) : (
          <div className="flex flex-col items-center gap-2 p-3 text-center">
            <FileIcon kind={item.kind} size={36} />
            <span className="line-clamp-2 text-xs [overflow-wrap:anywhere] text-sub">
              {item.name}
            </span>
          </div>
        )}
      </div>
      {item.kind === 'video' && (
        <span className="pointer-events-none absolute right-2 bottom-2 grid size-7 place-items-center rounded-full bg-black/55 text-white">
          <Icon name="play" size={16} />
        </span>
      )}
      <div className="shade" />
      <button
        className="check"
        aria-label={`Select ${item.name}`}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
      >
        <Icon name="check" size={16} />
      </button>
    </div>
  );
}

function FolderView({ bundle }: { bundle: SharedBundle }) {
  const [open, setOpen] = useState<SharePayloadItem | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState('');

  const groups = useMemo(() => {
    const m = new Map<string, SharePayloadItem[]>();
    for (const i of bundle.items) m.set(i.dir, [...(m.get(i.dir) ?? []), i]);
    return [...m.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
      .map(([dir, items]) => ({
        dir,
        items: items.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
      }));
  }, [bundle]);

  const total = bundle.items.reduce((n, i) => n + i.size, 0);
  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });

  const downloadMany = async (list: SharePayloadItem[]) => {
    setError('');
    try {
      for (const [n, i] of list.entries()) {
        setProgress(list.length > 1 ? `${n + 1} of ${list.length}` : '…');
        await saveItem(bundle, i, { memory: true });
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError'))
        setError(e instanceof Error ? e.message : 'Download failed.');
    } finally {
      setProgress(null);
    }
  };
  const chosen = bundle.items.filter((i) => sel.has(i.id));
  const busy = progress !== null;

  return (
    <div className="mx-auto flex h-full max-w-6xl flex-col px-4">
      <header className="flex flex-none items-center gap-3 py-4">
        {sel.size > 0 ? (
          <>
            <button
              className="icon-btn"
              aria-label="Clear selection"
              onClick={() => setSel(new Set())}
            >
              <Icon name="close" size={22} />
            </button>
            <span className="mr-auto text-lg font-semibold">{sel.size} selected</span>
            <button
              className="btn btn-text"
              onClick={() => setSel(new Set(bundle.items.map((i) => i.id)))}
            >
              Select all
            </button>
            <button
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void downloadMany(chosen)}
            >
              <Icon name="download" size={20} /> {busy ? progress : 'Download selected'}
            </button>
          </>
        ) : (
          <>
            <Logo size={30} />
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-xl font-bold">{bundle.payload.title}</h1>
              <div className="text-sm text-sub">
                {bundle.items.length} file{bundle.items.length === 1 ? '' : 's'} ·{' '}
                {formatBytes(total)}
              </div>
            </div>
            <button
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void downloadMany(bundle.items)}
            >
              <Icon name="download" size={20} /> {busy ? progress : 'Download all'}
            </button>
          </>
        )}
      </header>
      {error && <p className="error pb-2">{error}</p>}
      <div className="min-h-0 flex-1 overflow-auto pb-10">
        {groups.map((g) => (
          <section key={g.dir} className="mb-5">
            {g.dir && <h2 className="mb-2 text-sm font-semibold text-sub">{g.dir}</h2>}
            <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-1">
              {g.items.map((i) => (
                <SharedTile
                  key={i.id}
                  bundle={bundle}
                  item={i}
                  selected={sel.has(i.id)}
                  selecting={sel.size > 0}
                  onOpen={() => setOpen(i)}
                  onToggle={() => toggle(i.id)}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
      {open && <Viewer bundle={bundle} item={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** Public page behind a share link: /s/<id>#<key>. Needs no login. */
export function SharePage() {
  const { id } = useParams();
  const [head, setHead] = useState<Head | null>(null);
  const [bundle, setBundle] = useState<SharedBundle | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    void (async () => {
      const h = await fetchHead(id ?? '');
      if (!alive) return;
      setHead(h);
      if (h.state === 'open') {
        try {
          const b = await openWithFragment(id!, h.data, location.hash.slice(1));
          if (alive) setBundle(b);
        } catch (e) {
          if (alive) setError(e instanceof Error ? e.message : 'This link could not be opened.');
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [id]);

  if (bundle) {
    const exp = bundle.expiresAt !== null ? describeExpiry(bundle.expiresAt).text : null;
    return (
      <div className="h-full" data-expiry={exp ?? undefined}>
        {bundle.kind === 'file' && bundle.items[0] ? (
          <Viewer bundle={bundle} item={bundle.items[0]} />
        ) : (
          <FolderView bundle={bundle} />
        )}
      </div>
    );
  }
  if (!head && !error)
    return (
      <div className="flex h-full items-center justify-center">
        <div className="spinner dark" />
      </div>
    );
  if (error)
    return (
      <Card>
        <h1 className="mb-1 text-xl font-bold">Can’t open this link</h1>
        <p className="text-sm text-sub">{error}</p>
      </Card>
    );
  if (head?.state === 'locked') return <PasswordForm info={head.info} onOpen={setBundle} />;
  if (head?.state === 'error') {
    const [title, text] = MESSAGE[head.code] ?? ['Can’t open this link', head.message];
    return (
      <Card>
        <h1 className="mb-1 text-xl font-bold">{title}</h1>
        <p className="text-sm text-sub">{text}</p>
      </Card>
    );
  }
  return (
    <div className="flex h-full items-center justify-center">
      <div className="spinner dark" />
    </div>
  );
}
