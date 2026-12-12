import { useEffect } from 'react';
import { unlockApp, useAppLock } from '../lib/appLock';
import { Logo } from './icons';

/** Covers the whole app while it is locked, and asks for the phone's fingerprint or screen lock. */
export function AppLockScreen() {
  const locked = useAppLock((s) => s.locked);
  const error = useAppLock((s) => s.error);
  const busy = useAppLock((s) => s.busy);
  useEffect(() => {
    if (locked) void unlockApp();
  }, [locked]);
  if (!locked) return null;
  return (
    <div
      role="presentation"
      className="safe-top safe-bottom fixed inset-0 z-[100] flex flex-col items-center justify-center gap-4 bg-paper px-8 text-center"
    >
      <Logo size={72} />
      <h1 className="text-2xl font-bold">TeleVault is locked</h1>
      <p className="text-sub">Use your fingerprint or screen lock to open it.</p>
      {error && <p className="error">{error}</p>}
      <button className="btn btn-primary mt-2" disabled={busy} onClick={() => void unlockApp()}>
        Unlock
      </button>
    </div>
  );
}
