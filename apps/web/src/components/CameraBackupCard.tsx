import { useEffect, useState } from 'react';
import {
  BACKUP_FOLDER,
  backupNow,
  hasAccess,
  requestAccess,
  requestNotifications,
  useBackup,
} from '../lib/cameraBackup';
import { Icon } from './icons';

const Check = ({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) => (
  <label className="flex cursor-pointer items-start gap-3 py-2">
    <input
      type="checkbox"
      className="mt-1 size-5 accent-[var(--accent)]"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />
    <span>
      <span className="block text-[15px]">{label}</span>
      {hint && <span className="block text-sm text-sub">{hint}</span>}
    </span>
  </label>
);

/** Android app only: choose what to back up from the camera folder, and run it. */
export function CameraBackupCard() {
  const { s, running, set } = useBackup();
  const [msg, setMsg] = useState('');
  const [access, setAccess] = useState<boolean | null>(null);
  const [fromNow, setFromNow] = useState(true);

  useEffect(() => {
    void hasAccess().then(setAccess);
  }, [s.images, s.videos]);

  const enable = async () => {
    setMsg('');
    if (!s.images && !s.videos) return setMsg('Choose photos, videos or both first.');
    if (!(await requestAccess())) {
      setAccess(false);
      return setMsg(
        'TeleVault needs permission to read your photos. Allow it in Android settings.',
      );
    }
    setAccess(true);
    // "Only new" starts counting now; otherwise everything already in the camera folder is included.
    set({ enabled: true, since: fromNow ? Math.floor(Date.now() / 1000) : 0 });
    void requestNotifications();
  };

  const run = async () => {
    setMsg('');
    setMsg((await backupNow()).text);
  };

  return (
    <section className="rounded-3xl bg-paper2 p-4">
      <h2 className="mb-1 text-sm font-semibold text-sub">Camera backup</h2>
      <p className="mb-2 text-sm text-sub">
        Copies photos and videos from your camera folder, encrypted, into the “{BACKUP_FOLDER}”
        folder. When on, it also runs by itself shortly after a new photo is taken, even with the
        app closed.
      </p>
      <Check label="Photos" checked={s.images} onChange={(v) => set({ images: v })} />
      <Check label="Videos" checked={s.videos} onChange={(v) => set({ videos: v })} />
      <Check
        label="Wi-Fi only"
        hint="Do not use mobile data for backups."
        checked={s.wifiOnly}
        onChange={(v) => set({ wifiOnly: v })}
      />
      <Check
        label="Only while charging"
        hint="Automatic backups wait until the phone is plugged in."
        checked={s.chargingOnly}
        onChange={(v) => set({ chargingOnly: v })}
      />
      {!s.enabled ? (
        <>
          <div className="my-2 flex flex-col gap-1 rounded-xl bg-fill p-3 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="cb-from"
                checked={fromNow}
                onChange={() => setFromNow(true)}
              />
              Only photos taken from now on
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="cb-from"
                checked={!fromNow}
                onChange={() => setFromNow(false)}
              />
              Also the photos already on this phone
            </label>
          </div>
          <button className="btn btn-primary btn-block" onClick={() => void enable()}>
            <Icon name="upload" size={20} /> Turn on camera backup
          </button>
        </>
      ) : (
        <div className="flex flex-col gap-2">
          <button
            className="btn btn-primary btn-block"
            disabled={running}
            onClick={() => void run()}
          >
            <Icon name="upload" size={20} /> {running ? 'Checking…' : 'Back up now'}
          </button>
          <button className="btn btn-block" onClick={() => set({ enabled: false })}>
            Turn off
          </button>
        </div>
      )}
      {access === false && s.enabled && (
        <p className="error mt-2">Photo access is off. Allow it in Android settings.</p>
      )}
      {(msg || s.lastRun) && (
        <p className="mt-2 text-sm text-sub">
          {msg || s.lastRun?.text}
          {!msg && s.lastRun ? ` (${new Date(s.lastRun.at).toLocaleString()})` : ''}
        </p>
      )}
    </section>
  );
}
