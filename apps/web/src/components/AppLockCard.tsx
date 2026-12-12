import { useState } from 'react';
import { GRACE_CHOICES, setAppLock, setGrace, useAppLock } from '../lib/appLock';

/** Android app only: ask for the phone's fingerprint or screen lock to open TeleVault. */
export function AppLockCard() {
  const { enabled, graceMs, busy } = useAppLock();
  const [msg, setMsg] = useState('');
  return (
    <section className="rounded-3xl bg-paper2 p-4">
      <h2 className="mb-1 text-sm font-semibold text-sub">App lock</h2>
      <p className="mb-3 text-sm text-sub">
        Ask for your fingerprint, face or phone screen lock before TeleVault opens. It also hides
        the app from screenshots and the recent-apps view.
      </p>
      <label className="flex cursor-pointer items-center gap-3 py-1">
        <input
          type="checkbox"
          className="size-5 accent-[var(--accent)]"
          checked={enabled}
          disabled={busy}
          onChange={(e) => void setAppLock(e.target.checked).then(setMsg)}
        />
        <span className="text-[15px]">Lock TeleVault with my phone&apos;s lock</span>
      </label>
      {enabled && (
        <div className="mt-3">
          <div className="mb-1 text-sm text-sub">Lock again</div>
          <div className="flex flex-wrap gap-2">
            {GRACE_CHOICES.map((c) => (
              <button
                key={c.ms}
                className={`btn ${graceMs === c.ms ? 'btn-primary' : ''}`}
                onClick={() => setGrace(c.ms)}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {msg && <p className="error mt-2">{msg}</p>}
      <p className="mt-3 text-xs text-sub">
        You can also lock single folders: open a folder&apos;s ⋮ menu and choose Lock folder.
      </p>
    </section>
  );
}
