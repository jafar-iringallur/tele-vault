import { setKeepAwake } from './wakeLock';
import { create } from 'zustand';
import { askConfirm } from '../components/dialogs';
import { ApiHttpError, api } from './api/client';
import type { FileDto } from './api/types';
import { cache } from './cache/db';
import { recordRows, useDrive, type DFile } from './drive/store';
import { ChunkReader, MemorySink, downloadFile, type DownloadSink } from './pipeline/download';
import { uploadFile } from './pipeline/upload';
import { requireKeys } from './session';
import { getStorage } from './telegram/storage';

export interface Transfer {
  id: string;
  kind: 'upload' | 'download';
  name: string;
  size: number;
  done: number;
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled' | 'skipped';
  error?: string;
}

interface TransferState {
  items: Transfer[];
  patch: (id: string, p: Partial<Transfer>) => void;
}

export const useTransfers = create<TransferState>((set) => ({
  items: [],
  patch: (id, p) => set((s) => ({ items: s.items.map((t) => (t.id === id ? { ...t, ...p } : t)) })),
}));

const controllers = new Map<string, AbortController>();
const add = (t: Transfer) => useTransfers.setState((s) => ({ items: [...s.items, t] }));
const patch = (id: string, p: Partial<Transfer>) => useTransfers.getState().patch(id, p);

export function cancelTransfer(id: string) {
  controllers.get(id)?.abort();
  const t = useTransfers.getState().items.find((x) => x.id === id);
  if (t?.status === 'queued') patch(id, { status: 'cancelled' });
}

export const clearFinished = () =>
  useTransfers.setState((s) => ({
    items: s.items.filter((t) => t.status === 'queued' || t.status === 'running'),
  }));

const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Failed');

// ---- uploads: one file at a time -----------------------------------------------------------

let draining = false;
export interface UploadExtras {
  /** Never ask about duplicates: skip them (automatic backups have no one to ask). */
  silent?: boolean;
  /** Called once, with how the upload ended. */
  onSettled?: (status: Transfer['status']) => void;
}
const queue: Array<{ id: string; file: File; folderId: string | null; extras?: UploadExtras }> = [];

export function enqueueUploads(
  files: File[],
  folderId: string | null,
  extras?: UploadExtras,
): void {
  for (const file of files) {
    const id = crypto.randomUUID();
    add({ id, kind: 'upload', name: file.name, size: file.size, done: 0, status: 'queued' });
    queue.push({ id, file, folderId, extras });
  }
  void drain();
}

async function drain() {
  if (draining) return;
  draining = true;
  try {
    for (let job = queue.shift(); job; job = queue.shift()) {
      if (useTransfers.getState().items.find((t) => t.id === job!.id)?.status === 'cancelled')
        continue;
      await runUpload(job.id, job.file, job.folderId, job.extras);
    }
  } finally {
    draining = false;
  }
}

async function runUpload(id: string, file: File, folderId: string | null, extras?: UploadExtras) {
  const ctrl = new AbortController();
  controllers.set(id, ctrl);
  patch(id, { status: 'running' });
  try {
    const keys = requireKeys();
    const storage = await getStorage();
    const res = await uploadFile(
      file,
      {
        storage,
        keys,
        hasDuplicate: (mac) =>
          Object.values(useDrive.getState().files).some((f) => f.dedupMac === mac),
        createFile: async (body) => {
          try {
            const row = await api.createFile(body);
            await recordRows([], [row as FileDto]);
          } catch (e) {
            // Telegram already has the bytes: keep the record and retry later instead of losing it.
            if (e instanceof ApiHttpError && e.status >= 400 && e.status < 500) throw e;
            await cache.addPending(body);
            useDrive
              .getState()
              .setToast('Saved locally; will finish registering this file when online.');
          }
        },
      },
      {
        folderId,
        signal: ctrl.signal,
        onProgress: (done, total) => patch(id, { done, size: total }),
        onDuplicate: () =>
          extras?.silent
            ? Promise.resolve(false)
            : askConfirm({
                title: 'Duplicate file',
                message: `“${file.name}” is already in your vault. Keep both copies?`,
                confirm: 'Keep both',
                cancel: 'Skip',
              }),
      },
    );
    patch(id, { status: res.status === 'skipped' ? 'skipped' : 'done', done: file.size });
  } catch (e) {
    const aborted = ctrl.signal.aborted;
    patch(id, { status: aborted ? 'cancelled' : 'error', error: aborted ? undefined : errMsg(e) });
  } finally {
    controllers.delete(id);
    extras?.onSettled?.(useTransfers.getState().items.find((t) => t.id === id)?.status ?? 'error');
  }
}

/** Finish registering files whose Telegram upload completed but whose D1 row did not. */
export async function retryPending(): Promise<void> {
  for (const body of await cache.listPending()) {
    try {
      const row = await api.createFile(body);
      await recordRows([], [row]);
      await cache.removePending(String(body.id));
    } catch (e) {
      if (e instanceof ApiHttpError && e.status >= 400 && e.status < 500) {
        await cache.removePending(String(body.id)); // 409 duplicate or invalid: retrying cannot help
      }
    }
  }
}

// ---- downloads --------------------------------------------------------------------------------

type SavePicker = (o: { suggestedName: string }) => Promise<{
  createWritable(): Promise<{
    write(b: Uint8Array): Promise<void>;
    close(): Promise<void>;
    abort(): Promise<void>;
  }>;
}>;

const MEMORY_LIMIT = 1_000_000_000;

export async function downloadToDevice(
  file: DFile,
  opts: { memory?: boolean } = {},
): Promise<void> {
  const id = crypto.randomUUID();
  const ctrl = new AbortController();
  controllers.set(id, ctrl);
  add({ id, kind: 'download', name: file.name, size: file.sizePlain, done: 0, status: 'running' });
  try {
    // The save dialog needs the click's user gesture, so ask before any slow work.
    const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
    let sink: DownloadSink;
    let memory: MemorySink | null = null;
    if (picker && !opts.memory) {
      const handle = await picker({ suggestedName: file.name });
      const w = await handle.createWritable();
      sink = { write: (c) => w.write(c), close: () => w.close(), abort: () => w.abort() };
    } else {
      if (file.sizePlain > MEMORY_LIMIT) {
        throw new Error(
          'This browser cannot save large files. Use Chrome or Edge for files over 1 GB.',
        );
      }
      memory = new MemorySink();
      sink = memory;
    }
    const { mk } = requireKeys();
    const reader = await ChunkReader.open(await getStorage(), mk, file);
    await downloadFile(reader, file.chunkCount, sink, {
      signal: ctrl.signal,
      onProgress: (done) => patch(id, { done }),
    });
    if (memory) {
      const url = URL.createObjectURL(memory.blob(file.mime));
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
    patch(id, { status: 'done', done: file.sizePlain });
  } catch (e) {
    const aborted = ctrl.signal.aborted || (e instanceof DOMException && e.name === 'AbortError');
    patch(id, { status: aborted ? 'cancelled' : 'error', error: aborted ? undefined : errMsg(e) });
  } finally {
    controllers.delete(id);
  }
}

// Keep the screen on while anything is queued or running, so the phone does not freeze it.
useTransfers.subscribe((st) =>
  setKeepAwake(st.items.some((t) => t.status === 'queued' || t.status === 'running')),
);
