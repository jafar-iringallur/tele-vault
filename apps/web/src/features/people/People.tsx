import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { askConfirm, askText } from '../../components/dialogs';
import { Icon } from '../../components/icons';
import { Sheet, SheetItem } from '../../components/Sheet';
import { FileTile } from '../../components/Tiles';
import { useDrive } from '../../lib/drive/store';
import {
  acceptSuggestion,
  dismissSuggestion,
  findSuggestions,
  hidePerson,
  mergePeople,
  removeFace,
  rescanPerson,
  renamePerson,
  setCover,
  useFaces,
  type PersonView,
  type Suggestion,
} from '../../lib/faces/store';
import { MobileViewer } from '../browser/MobileViewer';
import { Preview } from '../browser/Preview';
import { EmptyState } from '../browser/Trash';
import { FaceCrop } from './FaceCrop';
import { FacesSettings, FacesStatus } from './FacesSettings';

const label = (p: PersonView) => p.name || 'Unnamed';

/** Where the People list was scrolled to, so coming back from a person lands in the same place. */
let listScroll = 0;

function PersonCard({ p, onOpen }: { p: PersonView; onOpen: () => void }) {
  return (
    <button onClick={onOpen} className="flex flex-col items-center gap-1.5 text-center">
      <FaceCrop fileId={p.cover.fileId} faceID={p.cover.faceID} className="w-full max-w-[120px]" />
      <span className="w-full truncate text-sm font-medium">{label(p)}</span>
      <span className="-mt-1 text-xs text-sub">{p.fileIds.length}</span>
    </button>
  );
}

/** "Are these the same person?" cards, one at a time with dots, shown only when there are any. */
function SuggestionCards({ items }: { items: Suggestion[] }) {
  const toast = useDrive((s) => s.setToast);
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState(false);
  if (items.length === 0) return null;
  const side = (p: PersonView) => (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-1.5 text-center">
      <FaceCrop fileId={p.cover.fileId} faceID={p.cover.faceID} className="w-full max-w-[104px]" />
      <span className="w-full truncate text-sm font-medium">{label(p)}</span>
      <span className="-mt-1 text-xs text-sub">{p.fileIds.length} photos</span>
    </div>
  );
  const answer = async (s: Suggestion, same: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      if (same) {
        await acceptSuggestion(s);
        toast('Merged.');
      } else await dismissSuggestion(s);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="mt-3" aria-label="Suggestions">
      <div
        className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 [scrollbar-width:none]"
        onScroll={(e) => {
          const el = e.currentTarget;
          setAt(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)));
        }}
      >
        {items.map((s) => (
          <div
            key={s.id}
            className="w-full flex-none snap-center rounded-[28px] border border-stroke-faint bg-paper p-5"
          >
            <div className="mb-3 flex items-baseline justify-between gap-2">
              <span className="text-[15px] font-semibold">Are these the same person?</span>
              <span className="text-xs text-sub">Match {Math.round(s.score * 100)}%</span>
            </div>
            <div className="flex items-start gap-4">
              {side(s.a)}
              {side(s.b)}
            </div>
            <div className="mt-4 flex gap-3">
              <button className="btn flex-1" disabled={busy} onClick={() => void answer(s, false)}>
                No
              </button>
              <button
                className="btn btn-primary flex-1"
                disabled={busy}
                onClick={() => void answer(s, true)}
              >
                Yes, merge
              </button>
            </div>
          </div>
        ))}
      </div>
      {items.length > 1 && (
        <div className="mt-2 flex justify-center gap-1.5" aria-hidden>
          {items.map((s, i) => (
            <span
              key={s.id}
              className={`size-1.5 rounded-full ${i === Math.min(at, items.length - 1) ? 'bg-ink' : 'bg-ink/25'}`}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/** The People tab: everyone the scan found, named people first. Archived people are kept apart. */
export function PeopleScreen({ mobile }: { mobile: boolean }) {
  const { enabled, people, phase } = useFaces();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const query = q.trim().toLowerCase();
  const archivedCount = people.filter((p) => p.hidden).length;
  const version = useFaces((s) => s.version);
  // `version` also changes when a pair is answered, so the list refreshes.
  const suggestions = useMemo(() => findSuggestions(people), [people, version]);
  const scroller = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  // Searching looks through archived people too, so nobody is out of reach.
  const shown = people.filter((p) =>
    query
      ? label(p).toLowerCase().includes(query) || p.name.toLowerCase().includes(query)
      : !p.hidden,
  );

  // The list fills in after the first paint; put the scroll back once there is something to scroll.
  useLayoutEffect(() => {
    if (restored.current || shown.length === 0 || !scroller.current) return;
    restored.current = true;
    scroller.current.scrollTop = listScroll;
  }, [shown.length]);

  return (
    <div className="flex h-full flex-col">
      <header className="safe-top flex-none">
        <div className="flex h-14 items-center px-4">
          <h1 className="text-[26px] font-bold tracking-tight">People</h1>
        </div>
        {enabled && people.length > 0 && (
          <div className={`px-4 pb-2 ${mobile ? '' : 'mx-auto w-full max-w-3xl'}`}>
            <label className="flex h-11 items-center gap-3 rounded-full bg-search px-5">
              <Icon name="search" size={20} className="text-faint" />
              <input
                className="min-w-0 flex-1 bg-transparent text-[15px] outline-none"
                placeholder="Search people"
                aria-label="Search people"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              {q && (
                <button className="text-faint" aria-label="Clear search" onClick={() => setQ('')}>
                  <Icon name="close" size={18} />
                </button>
              )}
            </label>
          </div>
        )}
      </header>
      <div
        ref={scroller}
        onScroll={(e) => {
          if (restored.current) listScroll = e.currentTarget.scrollTop;
        }}
        className={`min-h-0 flex-1 overflow-auto px-4 pb-28 ${mobile ? '' : 'mx-auto w-full max-w-3xl'}`}
      >
        {enabled && <FacesStatus />}
        {enabled && !query && <SuggestionCards items={suggestions} />}
        {!enabled ? (
          <div className="pt-4">
            <EmptyState icon="people" title="Find people in your photos">
              Group your photos by who is in them, privately, on this device.
            </EmptyState>
            <FacesSettings />
          </div>
        ) : shown.length === 0 ? (
          query ? (
            <EmptyState icon="search" title="No one found">
              Try another name.
            </EmptyState>
          ) : (
            <EmptyState
              icon="people"
              title={phase === 'idle' ? 'No people yet' : 'Looking for faces…'}
            >
              People appear here once a few photos of the same face are found.
            </EmptyState>
          )
        ) : (
          <div className="grid grid-cols-3 gap-x-3 gap-y-5 pt-4 sm:grid-cols-4 md:grid-cols-5">
            {shown.map((p) => (
              <PersonCard key={p.key} p={p} onOpen={() => navigate(`/people/${p.key}`)} />
            ))}
          </div>
        )}
        {enabled && !query && archivedCount > 0 && (
          <button className="btn btn-text mt-6" onClick={() => navigate('/people/archived')}>
            View archived people ({archivedCount})
          </button>
        )}
        {enabled && (
          <div className="mt-8">
            <FacesSettings />
          </div>
        )}
      </div>
    </div>
  );
}

/** People set aside with "Archive": out of the main list, nothing deleted. */
export function ArchivedPeopleScreen({ mobile }: { mobile: boolean }) {
  const people = useFaces((s) => s.people);
  const navigate = useNavigate();
  const archived = people.filter((p) => p.hidden);
  return (
    <div className="flex h-full flex-col">
      <header className="safe-top flex-none">
        <div className="flex h-14 items-center gap-1 px-2">
          <button className="icon-btn" aria-label="Back" onClick={() => navigate('/people')}>
            <Icon name="back" />
          </button>
          <h1 className="text-[22px] font-bold tracking-tight">Archived people</h1>
        </div>
      </header>
      <div
        className={`min-h-0 flex-1 overflow-auto px-4 pb-28 ${mobile ? '' : 'mx-auto w-full max-w-3xl'}`}
      >
        {archived.length === 0 ? (
          <EmptyState icon="people" title="No archived people">
            Open a person and choose Archive to keep them out of the main list.
          </EmptyState>
        ) : (
          <div className="grid grid-cols-3 gap-x-3 gap-y-5 pt-4 sm:grid-cols-4 md:grid-cols-5">
            {archived.map((p) => (
              <PersonCard key={p.key} p={p} onOpen={() => navigate(`/people/${p.key}`)} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** One person: their photos, with rename, merge, hide and "not this person". */
export function PersonScreen({ mobile }: { mobile: boolean }) {
  const { key } = useParams();
  const navigate = useNavigate();
  const people = useFaces((s) => s.people);
  const files = useDrive((s) => s.files);
  const person = people.find((p) => p.key === key);
  const [menu, setMenu] = useState(false);
  const [merging, setMerging] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const photos = useMemo(
    () => (person ? person.fileIds.map((id) => files[id]).filter((f) => !!f) : []),
    [person, files],
  );
  const toast = useDrive((s) => s.setToast);
  const [sp, setSp] = useSearchParams();
  // Arriving from a face panel in the viewer: open that photo straight away.
  useEffect(() => {
    const want = sp.get('open');
    if (want && photos.some((f) => f.id === want)) {
      setOpen(want);
      setSp({}, { replace: true });
    }
  }, [sp, photos, setSp]);
  const [rescan, setRescan] = useState<[number, number] | null>(null);
  const stopRescan = useRef(false);

  const startRescan = async () => {
    if (!person) return;
    setMenu(false);
    const ok = await askConfirm({
      title: 'Scan this person again?',
      message: `Scans ${person.fileIds.length} photos again from the full-size originals (they are downloaded) and regroups the faces. Faces that match someone else move to that person. Your name and cover are kept.`,
      confirm: 'Scan again',
    });
    if (!ok) return;
    stopRescan.current = false;
    setRescan([0, person.fileIds.length]);
    try {
      const r = await rescanPerson(person, (d, t) => setRescan([d, t]), stopRescan);
      toast(
        `Scanned ${r.photos} photos again` +
          (r.moved > 0 ? `; ${r.moved} faces moved to other people.` : '.') +
          (r.skipped > 0 ? ` ${r.skipped} could not be read.` : ''),
      );
      if (r.key && r.key !== person.key) navigate(`/people/${r.key}`, { replace: true });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not scan again.');
    } finally {
      setRescan(null);
    }
  };

  if (!person)
    return (
      <div className="flex h-full flex-col">
        <button
          className="icon-btn m-2 safe-top"
          aria-label="Back"
          onClick={() => navigate('/people')}
        >
          <Icon name="back" />
        </button>
        <EmptyState icon="people" title="Person not found">
          They may have been merged with someone else.
        </EmptyState>
      </div>
    );

  const rename = async () => {
    setMenu(false);
    const name = await askText({
      title: 'Name this person',
      label: 'Name',
      initial: person.name,
      confirm: 'Save',
    });
    if (name === null) return;
    const id = await renamePerson(person, name);
    if (id !== person.key) navigate(`/people/${id}`, { replace: true });
  };

  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const selecting = sel.size > 0;
  const noop = () => toast('Open the photo from Files to change it.');
  const viewerProps = {
    files: photos,
    id: open ?? '',
    onChange: setOpen,
    onClose: () => setOpen(null),
    highlightKey: person?.key,
    onRename: noop,
    onMove: noop,
    onShare: noop,
  };

  return (
    <div className="relative flex h-full flex-col">
      <header className="safe-top flex-none">
        <div className="flex h-14 items-center gap-1 px-2">
          {selecting ? (
            <>
              <button
                className="icon-btn"
                aria-label="Clear selection"
                onClick={() => setSel(new Set())}
              >
                <Icon name="close" />
              </button>
              <span className="flex-1 text-lg font-semibold">{sel.size} selected</span>
              {sel.size === 1 && (
                <button
                  className="btn btn-text text-accent"
                  onClick={() => {
                    const face = person.faces.find((f) => sel.has(f.fileId));
                    setSel(new Set());
                    if (!face) return;
                    void setCover(person, face.faceID).then((id) => {
                      toast('Cover photo changed.');
                      if (id !== person.key) navigate(`/people/${id}`, { replace: true });
                    });
                  }}
                >
                  Use as cover
                </button>
              )}
              <button
                className="btn btn-text text-accent"
                onClick={() => {
                  void Promise.all(
                    person.faces
                      .filter((f) => sel.has(f.fileId))
                      .map((f) => removeFace(person, f.faceID)),
                  );
                  setSel(new Set());
                }}
              >
                Not {person.name || 'this person'}
              </button>
            </>
          ) : (
            <>
              <button className="icon-btn" aria-label="Back" onClick={() => navigate('/people')}>
                <Icon name="back" />
              </button>
              <button
                className="min-w-0 flex-1 truncate text-left text-[24px] font-bold"
                onClick={() => void rename()}
              >
                {person.name || <span className="text-sub">Add a name</span>}
              </button>
              <button className="icon-btn" aria-label="More" onClick={() => setMenu(true)}>
                <Icon name="more" />
              </button>
            </>
          )}
        </div>
      </header>
      {rescan && (
        <div className="flex flex-none items-center gap-3 px-4 pb-2 text-sm text-sub">
          <span className="flex-1">
            Scanning again… {rescan[0]} of {rescan[1]}
          </span>
          <button className="btn btn-text" onClick={() => (stopRescan.current = true)}>
            Stop
          </button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto pb-28">
        <div className="grid grid-cols-3 gap-1 px-3 md:grid-cols-5 lg:grid-cols-6">
          {photos.map((f) => (
            <FileTile
              key={f.id}
              file={f}
              radius="rounded-[14px]"
              selected={sel.has(f.id)}
              selecting={selecting}
              onOpen={() => setOpen(f.id)}
              onToggle={() => toggle(f.id)}
              onLongPress={() => toggle(f.id)}
            />
          ))}
        </div>
      </div>

      {menu && (
        <Sheet title={label(person)} onClose={() => setMenu(false)}>
          <SheetItem icon="edit" label="Name or rename" onClick={() => void rename()} />
          <SheetItem
            icon="replay"
            label="Scan this person again"
            onClick={() => void startRescan()}
          />
          <SheetItem
            icon="photos"
            label="Choose cover photo"
            onClick={() => {
              setMenu(false);
              toast('Press and hold a photo, then tap "Use as cover".');
            }}
          />
          <SheetItem
            icon="people"
            label="Same person as…"
            onClick={() => {
              setMenu(false);
              setMerging(true);
            }}
          />
          <SheetItem
            icon={person.hidden ? 'restore' : 'download'}
            label={person.hidden ? 'Restore to People' : 'Archive this person'}
            onClick={() => {
              setMenu(false);
              void hidePerson(person, !person.hidden);
              navigate(person.hidden ? '/people' : '/people/archived', { replace: true });
            }}
          />
        </Sheet>
      )}
      {merging && (
        <Sheet title="Same person as…" onClose={() => setMerging(false)}>
          <div className="grid grid-cols-3 gap-x-3 gap-y-4 pb-2">
            {people
              .filter((p) => p.key !== person.key)
              .map((p) => (
                <PersonCard
                  key={p.key}
                  p={p}
                  onOpen={() => {
                    setMerging(false);
                    void mergePeople(person, p).then((id) =>
                      navigate(`/people/${id}`, { replace: true }),
                    );
                  }}
                />
              ))}
          </div>
        </Sheet>
      )}
      {open && (mobile ? <MobileViewer {...viewerProps} /> : <Preview {...viewerProps} />)}
    </div>
  );
}
