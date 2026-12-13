import { useEffect, useMemo, useState } from 'react';
import { askConfirm, askText } from '../../components/dialogs';
import { Icon, type IconName } from '../../components/icons';
import { useDrive, type DFile } from '../../lib/drive/store';
import {
  facesOfFile,
  nameFace,
  personOfFace,
  removeFace,
  scanFile,
  useFaces,
  type FileFace,
} from '../../lib/faces/store';
import { requestThumb } from '../../lib/preview';
import { FaceCrop } from './FaceCrop';

export interface PeopleAction {
  label: string;
  icon: IconName;
  onClick: () => void;
}

/**
 * Faces in the photo being viewed: the boxes drawn on it, the actions for the viewer's menu, and
 * the panel that opens when a face is tapped. `highlightKey` shows one person's faces without the
 * "Show people" switch (when a photo is opened from that person's page).
 */
export function usePhotoPeople(
  file: DFile | undefined,
  o: {
    highlightKey?: string;
    mobile: boolean;
    onOpenPhoto: (fileId: string, key: string) => void;
    onOpenPerson: (key: string) => void;
  },
) {
  const enabled = useFaces((s) => s.enabled);
  useFaces((s) => s.version); // redraw when people or faces change
  const toast = useDrive((s) => s.setToast);
  const [show, setShow] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileId = file?.id ?? '';
  useEffect(() => setSelected(null), [fileId]);

  const isImage = file?.kind === 'image';
  const faces = isImage && enabled && file ? facesOfFile(file.id) : null;
  const visible = (faces ?? []).filter((f) => show || (o.highlightKey && f.key === o.highlightKey));
  const face = faces?.find((f) => f.faceID === selected) ?? null;

  // Escape closes the face panel before it closes the viewer.
  useEffect(() => {
    if (!face) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      setSelected(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [face]);

  const scan = async () => {
    if (!file || busy) return;
    if (!enabled) return toast('Turn on People first, in the People tab.');
    setBusy(true);
    toast('Looking for faces…');
    try {
      const n = await scanFile(file.id);
      setShow(true);
      toast(
        n === 0 ? 'No faces found in this photo.' : `Found ${n} ${n === 1 ? 'face' : 'faces'}.`,
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not scan this photo.');
    } finally {
      setBusy(false);
    }
  };

  const actions: PeopleAction[] = [];
  if (isImage) {
    if (!faces) actions.push({ label: 'Find people', icon: 'people', onClick: () => void scan() });
    else {
      actions.push({
        label: show ? 'Hide people' : 'Show people',
        icon: 'people',
        onClick: () => {
          setShow((v) => !v);
          setSelected(null);
        },
      });
      actions.push({ label: 'Scan this photo again', icon: 'replay', onClick: () => void scan() });
    }
  }

  const overlay =
    visible.length > 0 ? (
      <>
        {visible.map((f) => (
          <FaceBox key={f.faceID} face={f} selected={selected} onSelect={setSelected} />
        ))}
      </>
    ) : undefined;

  const panel =
    face && file ? (
      <FacePanel
        file={file}
        face={face}
        mobile={o.mobile}
        onClose={() => setSelected(null)}
        onOpenPhoto={o.onOpenPhoto}
        onOpenPerson={o.onOpenPerson}
      />
    ) : null;

  return { overlay, panel, actions, panelOpen: !!face };
}

function FaceBox({
  face,
  selected,
  onSelect,
}: {
  face: FileFace;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const on = selected === face.faceID;
  const { x, y, width, height } = face.box;
  return (
    <button
      data-no-swipe
      aria-label={face.name ? `Face: ${face.name}` : 'Face'}
      // Keep the picture's own zoom and pan gestures out of the way of a tap on a face.
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => onSelect(face.faceID)}
      className="pointer-events-auto absolute rounded-xl"
      style={{
        left: `${x * 100}%`,
        top: `${y * 100}%`,
        width: `${width * 100}%`,
        height: `${height * 100}%`,
        border: `calc(${on ? 3 : 2}px / var(--zs, 1)) solid ${on ? 'var(--accent, #4f8cff)' : 'rgb(255 255 255 / 0.9)'}`,
        boxShadow: '0 0 0 1px rgb(0 0 0 / 0.35)',
        opacity: selected && !on ? 0.5 : 1,
      }}
    >
      {face.name && (
        <span
          className="absolute left-1/2 top-full mt-1 whitespace-nowrap rounded-full bg-black/75 px-2 py-0.5 text-xs font-medium text-white"
          style={{
            transform: 'translateX(-50%) scale(calc(1 / var(--zs, 1)))',
            transformOrigin: 'top center',
          }}
        >
          {face.name}
        </span>
      )}
    </button>
  );
}

function Thumb({ file, onClick }: { file: DFile; onClick: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => requestThumb(file, setUrl), [file]);
  return (
    <button
      onClick={onClick}
      aria-label={file.name}
      className="size-16 flex-none overflow-hidden rounded-2xl bg-fill"
    >
      {url && <img src={url} alt="" draggable={false} className="size-full object-cover" />}
    </button>
  );
}

/** What is known about a tapped face: who, other photos of them, and the actions. */
function FacePanel({
  file,
  face,
  mobile,
  onClose,
  onOpenPhoto,
  onOpenPerson,
}: {
  file: DFile;
  face: FileFace;
  mobile: boolean;
  onClose: () => void;
  onOpenPhoto: (fileId: string, key: string) => void;
  onOpenPerson: (key: string) => void;
}) {
  const files = useDrive((s) => s.files);
  const person = personOfFace(face.faceID);
  const others = useMemo(
    () =>
      person
        ? person.fileIds
            .filter((id) => id !== file.id)
            .map((id) => files[id])
            .filter((f) => !!f)
        : [],
    [person, files, file.id],
  );
  const [drag, setDrag] = useState(0);
  const startY = useMemo(() => ({ y: 0 }), []);

  const name = async () => {
    const n = await askText({
      title: face.name ? 'Rename this person' : 'Name this person',
      label: 'Name',
      initial: face.name,
      confirm: 'Save',
    });
    if (n !== null && n.trim()) await nameFace(face.faceID, n);
  };
  const notThem = async () => {
    if (!person) return;
    const ok = await askConfirm({
      title: 'Not this person?',
      message: `Takes this face out of ${person.name || 'this group'}. The photo stays.`,
      confirm: 'Remove face',
    });
    if (ok) await removeFace(person, face.faceID);
  };

  const body = (
    <>
      <div className="flex items-center gap-3">
        <FaceCrop fileId={file.id} faceID={face.faceID} className="size-14 flex-none" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-lg font-semibold">{face.name || 'Unnamed'}</div>
          <div className="text-sm text-sub">
            {person
              ? `${person.fileIds.length} ${person.fileIds.length === 1 ? 'photo' : 'photos'}`
              : face.grouped
                ? 'Only seen in this photo so far'
                : 'Too small or blurry to group with others'}
          </div>
        </div>
        <button className="icon-btn" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {face.grouped && (
          <button className="btn" onClick={() => void name()}>
            <Icon name="edit" size={18} /> {face.name ? 'Rename' : 'Add a name'}
          </button>
        )}
        {person && (
          <button className="btn" onClick={() => onOpenPerson(person.key)}>
            <Icon name="people" size={18} /> All photos
          </button>
        )}
        {person && (
          <button className="btn btn-text" onClick={() => void notThem()}>
            Not this person
          </button>
        )}
      </div>
      {others.length > 0 && (
        <>
          <div className="mt-4 mb-2 text-sm font-semibold text-sub">Other photos</div>
          <div className="flex gap-2 overflow-x-auto pb-1" data-no-swipe>
            {others.slice(0, 40).map((f) => (
              <Thumb key={f.id} file={f} onClick={() => onOpenPhoto(f.id, person!.key)} />
            ))}
          </div>
        </>
      )}
    </>
  );

  if (!mobile)
    return (
      <aside
        aria-label="Person in this photo"
        className="flex w-80 flex-none flex-col overflow-auto bg-paper p-4 text-ink"
      >
        {body}
      </aside>
    );

  // Phone: a panel at the bottom that leaves the photo visible; drag it down to close.
  return (
    <div
      data-no-swipe
      role="region"
      aria-label="Person in this photo"
      className="sheet-up safe-bottom absolute inset-x-0 bottom-0 z-20 max-h-[55%] overflow-auto rounded-t-[28px] bg-paper px-4 pt-2 pb-4 text-ink shadow-2xl"
      style={{
        transform: drag ? `translateY(${drag}px)` : undefined,
        transition: drag ? 'none' : 'transform 0.2s',
      }}
    >
      <div
        className="-mx-4 mb-1 flex h-7 touch-none items-center justify-center"
        onTouchStart={(e) => (startY.y = e.touches[0]!.clientY)}
        onTouchMove={(e) => setDrag(Math.max(0, e.touches[0]!.clientY - startY.y))}
        onTouchEnd={() => {
          if (drag > 70) onClose();
          setDrag(0);
        }}
      >
        <div className="h-1 w-10 rounded-full bg-fill-muted" />
      </div>
      {body}
    </div>
  );
}
