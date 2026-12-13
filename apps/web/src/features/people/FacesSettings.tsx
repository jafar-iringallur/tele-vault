import { askConfirm } from '../../components/dialogs';
import { MODEL_TOTAL_BYTES } from '../../lib/faces/models';
import {
  resetFaces,
  setFacesEnabled,
  setScanOriginals,
  startFaces,
  useFaces,
} from '../../lib/faces/store';
import { useDrive } from '../../lib/drive/store';

export function FacesStatus() {
  const { enabled, phase, modelProgress, scanned, total, error } = useFaces();
  if (!enabled) return null;
  let text = '';
  if (phase === 'models') text = `Downloading the face models… ${Math.round(modelProgress * 100)}%`;
  else if (phase === 'waiting') text = `Waiting for Wi-Fi to scan full-size photos… ${scanned} of ${total} done`;
  else if (phase === 'scanning') text = `Finding people… ${scanned} of ${total} photos`;
  else if (phase === 'idle' && total > 0) text = `${scanned} photos scanned`;
  if (phase === 'error')
    return (
      <p className="error text-sm">
        {error}{' '}
        <button className="underline" onClick={() => void startFaces()}>
          Retry
        </button>
      </p>
    );
  if (!text) return null;
  const pct = phase === 'models' ? modelProgress : total ? scanned / total : 0;
  return (
    <div>
      <p className="text-sm text-sub">{text}</p>
      {phase !== 'idle' && (
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-fill">
          <div className="h-full bg-accent transition-[width]" style={{ width: `${pct * 100}%` }} />
        </div>
      )}
    </div>
  );
}

/** Turn people recognition on or off, and clear what it learned. Used on every screen size. */
export function FacesSettings() {
  const { enabled, originals } = useFaces();
  const setToast = useDrive((s) => s.setToast);
  return (
    <section className="rounded-3xl bg-paper2 p-4">
      <h2 className="mb-1 text-sm font-semibold text-sub">People</h2>
      <p className="mb-3 text-sm text-sub">
        Finds the faces in your photos and groups them by person. It all happens on this device:
        photos are never sent anywhere to be analysed, and the results are encrypted like
        everything else.
      </p>
      <label className="flex cursor-pointer items-center gap-3 py-1">
        <input
          type="checkbox"
          className="size-5 accent-[var(--accent)]"
          checked={enabled}
          onChange={(e) => setFacesEnabled(e.target.checked)}
        />
        <span className="text-[15px]">Recognise people in my photos</span>
      </label>
      {enabled ? (
        <>
          <label className="mt-1 flex cursor-pointer items-center gap-3 py-1">
            <input
              type="checkbox"
              className="size-5 accent-[var(--accent)]"
              checked={originals}
              onChange={(e) => setScanOriginals(e.target.checked)}
            />
            <span className="text-[15px]">
              Scan full-size photos
              <span className="block text-xs text-sub">
                Finds small faces much more reliably. New uploads are scanned on the spot; older
                photos are downloaded for it, on Wi-Fi only. Turn off to scan the small previews
                instead (faster, less accurate).
              </span>
            </span>
          </label>
          <div className="mt-3">
            <FacesStatus />
          </div>
          <button
            className="btn mt-3"
            onClick={() =>
              void (async () => {
                if (
                  await askConfirm({
                    title: 'Delete face data?',
                    message:
                      'Removes every scanned face and person name, here and on the server, and starts again. Your photos are not touched.',
                    confirm: 'Delete',
                    danger: true,
                  })
                )
                  await resetFaces().catch((e) =>
                    setToast(e instanceof Error ? e.message : 'Failed'),
                  );
              })()
            }
          >
            Delete face data
          </button>
        </>
      ) : (
        <p className="mt-2 text-xs text-sub">
          Downloads the face models once ({Math.round(MODEL_TOTAL_BYTES / 1e6)} MB). Scanning uses
          battery, so the first pass over a big library takes a while.
        </p>
      )}
    </section>
  );
}
