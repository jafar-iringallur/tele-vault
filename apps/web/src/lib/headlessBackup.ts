import { loadFromCache, syncNow } from './drive/store';
import { backupNow, useBackup } from './cameraBackup';
import { touchDeviceSession } from './deviceSession';
import { useSession } from './session';
import { useTransfers } from './transfers';

interface Bridge {
  done(result: string): void;
}
const bridge = () => (window as unknown as { TVBackground: Bridge }).TVBackground;

const MAX_MS = 50 * 60_000;

/**
 * Runs inside the hidden page that the phone's background job opens (see BackupWorker.java):
 * resumes the remembered session, uploads whatever is new, then reports back and lets the job end.
 */
export async function runHeadlessBackup(): Promise<void> {
  const report = (status: string, extra: object = {}) =>
    bridge().done(JSON.stringify({ status, ...extra }));
  try {
    if (!useBackup.getState().s.enabled) return report('off');
    await useSession.getState().boot();
    if (useSession.getState().phase !== 'unlocked') return report('locked');
    void touchDeviceSession();
    await loadFromCache();
    await syncNow();
    const r = await backupNow();
    const started = Date.now();
    const busy = () =>
      useTransfers.getState().items.some((t) => t.status === 'queued' || t.status === 'running');
    while (busy() && Date.now() - started < MAX_MS)
      await new Promise((res) => setTimeout(res, 1000));
    const items = useTransfers.getState().items;
    const failed = items.filter((t) => t.status === 'error').length;
    const uploaded = items.filter((t) => t.status === 'done').length;
    report(failed > 0 ? 'partial' : 'ok', { queued: r.queued, uploaded, failed, text: r.text });
  } catch (e) {
    report('error', { message: e instanceof Error ? e.message : 'failed' });
  }
}
