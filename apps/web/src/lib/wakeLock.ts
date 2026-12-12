/** Keeps the screen on while uploads run, so the phone does not sleep and freeze them. */

type Sentinel = { release(): Promise<void> };
type WakeNav = { wakeLock?: { request(type: 'screen'): Promise<Sentinel> } };

let sentinel: Sentinel | null = null;
let wanted = false;

async function acquire() {
  if (!wanted || sentinel || document.visibilityState !== 'visible') return;
  try {
    sentinel = (await (navigator as WakeNav).wakeLock?.request('screen')) ?? null;
  } catch {
    sentinel = null; // not supported, or refused (low battery): uploads still run
  }
}

// The lock is released when the tab is hidden; take it again when it is visible.
if (typeof document !== 'undefined')
  document.addEventListener('visibilitychange', () => {
    sentinel = null;
    void acquire();
  });

export function setKeepAwake(on: boolean) {
  wanted = on;
  if (on) void acquire();
  else {
    const s = sentinel;
    sentinel = null;
    void s?.release().catch(() => undefined);
  }
}

export const wakeLockSupported = () => typeof navigator !== 'undefined' && 'wakeLock' in navigator;
