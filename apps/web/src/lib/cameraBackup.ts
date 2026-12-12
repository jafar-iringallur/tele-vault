import { Capacitor, registerPlugin } from '@capacitor/core';
import { Network } from '@capacitor/network';
import { create } from 'zustand';
import { createFolder } from './drive/actions';
import { syncNow, useDrive } from './drive/store';
import { isNativeApp } from './env';
import { enqueueUploads } from './transfers';

/** What the native side (CameraBackupPlugin.java) offers. */
export interface MediaItem {
  id: number;
  uri: string;
  kind: 'image' | 'video';
  name: string;
  mime: string;
  size: number;
  dateAdded: number;
  takenAt: number;
}
interface NativePlugin {
  status(): Promise<{ images: boolean; videos: boolean }>;
  requestAccess(o: {
    images: boolean;
    videos: boolean;
  }): Promise<{ images: boolean; videos: boolean }>;
  list(o: {
    images: boolean;
    videos: boolean;
    afterDate: number;
    limit: number;
  }): Promise<{ items: MediaItem[] }>;
  /** Tells the phone when to run backups by itself (and cancels them when off). */
  configure(o: {
    enabled: boolean;
    images: boolean;
    videos: boolean;
    wifiOnly: boolean;
    chargingOnly: boolean;
  }): Promise<void>;
  requestNotifications(): Promise<{ granted: boolean }>;
}
/** Present only in the hidden page of the background worker (see BackupWorker.java). */
interface BackgroundBridge {
  status(): string;
  list(args: string): string;
  done(result: string): void;
}
const bridge = (): BackgroundBridge | null =>
  (window as unknown as { TVBackground?: BackgroundBridge }).TVBackground ?? null;
export const isHeadless = (): boolean => bridge() !== null;

const backgroundNative: NativePlugin = {
  status: async () => JSON.parse(bridge()!.status()),
  requestAccess: async () => JSON.parse(bridge()!.status()),
  list: async (o) => JSON.parse(bridge()!.list(JSON.stringify(o))),
  configure: async () => undefined,
  requestNotifications: async () => ({ granted: false }),
};
const native: NativePlugin | null = !isNativeApp
  ? null
  : isHeadless()
    ? backgroundNative
    : registerPlugin<NativePlugin>('CameraBackup');

export const BACKUP_FOLDER = 'Camera backup';
const KEY = 'tv-camera-backup';
const DONE_KEY = 'tv-camera-backup-done';
const BATCH = 500;
const LAZY_BLOB_MAX = 40_000_000;

export interface BackupSettings {
  enabled: boolean;
  images: boolean;
  videos: boolean;
  wifiOnly: boolean;
  chargingOnly: boolean;
  /** Only items added after this moment are backed up (unix seconds). 0 = everything. */
  since: number;
  folderId: string | null;
  lastRun: { at: number; queued: number; text: string } | null;
}

const DEFAULTS: BackupSettings = {
  enabled: false,
  images: true,
  videos: false,
  wifiOnly: true,
  chargingOnly: false,
  since: 0,
  folderId: null,
  lastRun: null,
};

function load(): BackupSettings {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as object) };
  } catch {
    return DEFAULTS;
  }
}

interface State {
  s: BackupSettings;
  running: boolean;
  set: (p: Partial<BackupSettings>) => void;
}
export const useBackup = create<State>((set, get) => ({
  s: load(),
  running: false,
  set: (p) => {
    const s = { ...get().s, ...p };
    localStorage.setItem(KEY, JSON.stringify(s));
    set({ s });
  },
}));

// Ids already handled (uploaded, or already in the vault). Kept so nothing is sent twice.
const doneIds = (): Set<number> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(DONE_KEY) ?? '[]') as number[]);
  } catch {
    return new Set();
  }
};
const markDone = (id: number) => {
  const d = doneIds();
  d.add(id);
  localStorage.setItem(DONE_KEY, JSON.stringify([...d]));
};

// Queued in this session but not finished: do not queue again if the button is pressed twice.
const inflight = new Set<number>();

export const backupAvailable = (): boolean => native !== null;

export async function hasAccess(): Promise<boolean> {
  if (!native) return false;
  const { images, videos } = useBackup.getState().s;
  const st = await native.status();
  return (!images || st.images) && (!videos || st.videos);
}

export async function requestAccess(): Promise<boolean> {
  if (!native) return false;
  const { images, videos } = useBackup.getState().s;
  const st = await native.requestAccess({ images, videos });
  return (!images || st.images) && (!videos || st.videos);
}

/** A camera file read from the phone only as it is uploaded, never all in memory. */
export class PhoneFile {
  readonly lastModified: number;
  constructor(
    private item: MediaItem,
    readonly name = item.name,
    readonly size = item.size,
    readonly type = item.mime,
  ) {
    this.lastModified = item.takenAt;
  }
  private url = () =>
    isHeadless()
      ? `/_tv_content_/${encodeURIComponent(this.item.uri)}`
      : Capacitor.convertFileSrc(this.item.uri);
  stream(): ReadableStream<Uint8Array> {
    const url = this.url();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    return new ReadableStream<Uint8Array>({
      async start() {
        const res = await fetch(url);
        if (!res.ok || !res.body) throw new Error('Could not read this photo from the phone.');
        reader = res.body.getReader();
      },
      async pull(ctrl) {
        const { done, value } = await reader!.read();
        if (done) ctrl.close();
        else ctrl.enqueue(value);
      },
      cancel: () => reader?.cancel(),
    });
  }
  /** For thumbnails: the bytes as a Blob, only for files small enough. */
  async asBlob(): Promise<Blob | null> {
    if (this.size > LAZY_BLOB_MAX) return null;
    const res = await fetch(this.url());
    return res.ok ? new Blob([await res.arrayBuffer()], { type: this.type }) : null;
  }
}

/** The "Camera backup" folder at the top level; made on first use. */
async function backupFolderId(): Promise<string> {
  const find = () =>
    Object.values(useDrive.getState().folders).find(
      (f) => f.parentId === null && f.name === BACKUP_FOLDER && f.trashedAt === null,
    );
  const saved = useBackup.getState().s.folderId;
  const live = saved ? useDrive.getState().folders[saved] : undefined;
  if (live && live.trashedAt === null) return live.id;
  let f = find();
  if (!f) {
    await createFolder(null, BACKUP_FOLDER);
    f = find();
    if (!f) {
      await syncNow();
      f = find();
    }
  }
  if (!f) throw new Error('Could not create the Camera backup folder.');
  useBackup.getState().set({ folderId: f.id });
  return f.id;
}

async function onWifi(): Promise<boolean> {
  try {
    return (await Network.getStatus()).connectionType === 'wifi';
  } catch {
    return false;
  }
}

export interface BackupResult {
  queued: number;
  text: string;
}

/** Looks for new camera files and queues them for upload (once each). */
export async function backupNow(): Promise<BackupResult> {
  const st = useBackup.getState();
  if (!native) return { queued: 0, text: 'Camera backup works in the Android app.' };
  if (st.running) return { queued: 0, text: 'A backup is already running.' };
  useBackup.setState({ running: true });
  try {
    const { images, videos, wifiOnly, since } = useBackup.getState().s;
    if (!images && !videos) return finish(0, 'Choose photos, videos or both first.');
    if (!(await hasAccess())) return finish(0, 'Allow access to photos first.');
    // The background worker only starts on the right network; in the app, check here.
    if (wifiOnly && !isHeadless() && !(await onWifi())) return finish(0, 'Waiting for Wi-Fi.');

    const done = doneIds();
    const found: MediaItem[] = [];
    let after = since;
    // Page through the results; oldest first so an interrupted run resumes naturally.
    for (;;) {
      const { items } = await native.list({ images, videos, afterDate: after, limit: BATCH });
      found.push(...items.filter((i) => !done.has(i.id) && !inflight.has(i.id)));
      if (items.length < BATCH) break;
      after = items[items.length - 1]!.dateAdded;
    }
    if (found.length === 0) return finish(0, 'Everything is already backed up.');

    const folderId = await backupFolderId();
    for (const item of found) {
      inflight.add(item.id);
      const file = new PhoneFile(item) as unknown as File;
      enqueueUploads([file], folderId, {
        silent: true,
        onSettled: (status) => {
          // "skipped" = already in the vault. Failures are retried on the next run.
          if (status === 'done' || status === 'skipped') {
            markDone(item.id);
          }
          inflight.delete(item.id);
        },
      });
    }
    return finish(found.length, `${found.length} new item${found.length === 1 ? '' : 's'} queued.`);
  } catch (e) {
    return finish(0, e instanceof Error ? e.message : 'Backup failed.');
  } finally {
    useBackup.setState({ running: false });
  }
}

function finish(queued: number, text: string): BackupResult {
  useBackup.getState().set({ lastRun: { at: Date.now(), queued, text } });
  return { queued, text };
}

// ---- automatic backups ------------------------------------------------------------------------

/** Sends the settings to the phone, which schedules or cancels the background job. */
export async function pushSettings(): Promise<void> {
  if (!native || isHeadless()) return;
  const { enabled, images, videos, wifiOnly, chargingOnly } = useBackup.getState().s;
  await native
    .configure({ enabled, images, videos, wifiOnly, chargingOnly })
    .catch(() => undefined);
}

export async function requestNotifications(): Promise<void> {
  if (native && !isHeadless()) await native.requestNotifications().catch(() => undefined);
}

/**
 * While the app is open: keep the phone's schedule in step with the settings, and back up on
 * open and whenever the app comes back to the front. Returns the stop function.
 */
export function startAutoBackup(): () => void {
  if (!native || isHeadless()) return () => undefined;
  let last = JSON.stringify({ ...useBackup.getState().s, lastRun: null });
  void pushSettings();
  const run = () => {
    if (useBackup.getState().s.enabled) void backupNow();
  };
  const off = useBackup.subscribe((st) => {
    const now = JSON.stringify({ ...st.s, lastRun: null });
    if (now !== last) {
      last = now;
      void pushSettings();
    }
  });
  const vis = () => document.visibilityState === 'visible' && run();
  document.addEventListener('visibilitychange', vis);
  const t = setTimeout(run, 3000);
  return () => {
    off();
    clearTimeout(t);
    document.removeEventListener('visibilitychange', vis);
  };
}
