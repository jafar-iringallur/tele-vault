import { publicOrigin } from './env';
import {
  KDF_DEFAULT_PARAMS,
  SHARE_MAX_FILES,
  fromB64u,
  generateShareKey,
  newShareId,
  openFileKeyRaw,
  openShareKeyForOwner,
  randomBytes,
  sealShareKeyForOwner,
  sealSharePayload,
  sha256,
  sharePasswordMaterial,
  toB64u,
  wrapShareKey,
  type SharePayloadItem,
} from '@televault/shared';
import { create } from 'zustand';
import { api } from './api/client';
import type { ShareDto } from './api/types';
import { deriveInWorker } from './crypto/kdf';
import { descendants, useDrive, type DFile } from './drive/store';
import { requireKeys } from './session';

export const MIN_LINK_PASSWORD = 8;

// ---- expiry choices -------------------------------------------------------------------------

export type ExpiryChoice = '1d' | '7d' | '30d' | '90d' | 'custom' | 'never';
export const EXPIRY_LABEL: Record<ExpiryChoice, string> = {
  '1d': '1 day',
  '7d': '7 days',
  '30d': '30 days',
  '90d': '90 days',
  custom: 'Custom date…',
  never: 'Never expires',
};
export const DEFAULT_EXPIRY: ExpiryChoice = '30d';

/** Unix seconds for a choice. A custom date (YYYY-MM-DD) lasts until the end of that day. */
export function expiryAt(choice: ExpiryChoice, customDate: string): number | null {
  if (choice === 'never') return null;
  if (choice === 'custom') {
    const [y, m, d] = customDate.split('-').map(Number);
    if (!y || !m || !d) throw new Error('Pick a date.');
    return Math.floor(new Date(y, m - 1, d, 23, 59, 59).getTime() / 1000);
  }
  return Math.floor(Date.now() / 1000) + Number.parseInt(choice, 10) * 86_400;
}

export function describeExpiry(expiresAt: number | null): { text: string; expired: boolean } {
  if (expiresAt === null) return { text: 'Never expires', expired: false };
  const date = new Date(expiresAt * 1000).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  const expired = expiresAt * 1000 <= Date.now();
  return { text: expired ? `Expired ${date}` : `Expires ${date}`, expired };
}

// ---- the owner's list of links --------------------------------------------------------------

interface SharesState {
  shares: ShareDto[];
  loaded: boolean;
}
export const useShares = create<SharesState>(() => ({ shares: [], loaded: false }));

export async function loadShares(): Promise<void> {
  const { shares } = await api.shares();
  useShares.setState({ shares, loaded: true });
}

const upsert = (s: ShareDto) =>
  useShares.setState((st) => ({ shares: [s, ...st.shares.filter((x) => x.id !== s.id)] }));

export async function deleteShare(id: string): Promise<void> {
  await api.deleteShare(id);
  useShares.setState((st) => ({ shares: st.shares.filter((x) => x.id !== id) }));
}

export async function setShareExpiry(id: string, expiresAt: number | null): Promise<void> {
  const s = await api.patchShare(id, expiresAt);
  useShares.setState((st) => ({ shares: st.shares.map((x) => (x.id === id ? s : x)) }));
}

/** The URL to give out. Without a password the key rides in the #fragment, which is never sent. */
export async function shareUrl(s: ShareDto): Promise<string> {
  const base = `${publicOrigin()}/s/${s.id}`;
  if (s.hasPassword) return base;
  const { meta } = requireKeys();
  const sk = await openShareKeyForOwner(meta, fromB64u(s.keyEnc), s.id);
  return `${base}#${toB64u(sk)}`;
}

// ---- creating a link ------------------------------------------------------------------------

/** The names, sizes and file keys a link carries, from the current state of the drive. */
async function buildPayload(
  kind: 'file' | 'folder' | 'selection',
  targetId: string | null,
  selection: ShareSelection = { fileIds: [], folderIds: [] },
  selectionTitle = '',
): Promise<{ title: string; items: SharePayloadItem[] }> {
  const { mk } = requireKeys();
  const { files, folders } = useDrive.getState();

  let list: DFile[] = [];
  let title: string;
  let rootFolder: string | null = null;
  /** Selected folders keep their own name as the first path part. */
  const dirBase = new Map<string, string | null>();
  if (kind === 'selection') {
    const seen = new Set<string>();
    const add = (f: DFile, base: string | null) => {
      if (f.trashedAt !== null || seen.has(f.id)) return;
      seen.add(f.id);
      list.push(f);
      dirBase.set(f.id, base);
    };
    for (const id of selection.fileIds) if (files[id]) add(files[id]!, null);
    for (const id of selection.folderIds) {
      if (!folders[id]) continue;
      for (const f of descendants({ folders, files }, id).files) add(f, id);
    }
    title = selectionTitle.trim() || `${list.length} file${list.length === 1 ? '' : 's'}`;
    if (list.length === 0) throw new Error('There are no files to share in this selection.');
  } else if (kind === 'file') {
    const f = files[targetId!];
    if (!f) throw new Error('That file no longer exists.');
    list = [f];
    title = f.name;
  } else {
    const f = folders[targetId!];
    if (!f) throw new Error('That folder no longer exists.');
    list = descendants({ folders, files }, targetId!).files.filter((x) => x.trashedAt === null);
    title = f.name;
    rootFolder = f.id;
  }
  if (list.length === 0) throw new Error('This folder has no files to share.');
  if (list.length > SHARE_MAX_FILES)
    throw new Error(`A link can hold up to ${SHARE_MAX_FILES} files. This has ${list.length}.`);

  /** Folder names from the shared folder down to the file's folder. */
  const dirOf = (
    folderId: string | null,
    stopAt: string | null = rootFolder,
    include = false,
  ): string => {
    const parts: string[] = [];
    let cur = folderId;
    while (cur && cur !== stopAt) {
      const f = folders[cur];
      if (!f) break;
      parts.unshift(f.name);
      cur = f.parentId;
    }
    if (include && stopAt && folders[stopAt]) parts.unshift(folders[stopAt]!.name);
    return parts.join('/');
  };

  const items: SharePayloadItem[] = [];
  for (const f of list) {
    const fk = await openFileKeyRaw(mk, fromB64u(f.fkWrapped), f.id);
    items.push({
      id: f.id,
      dir:
        kind === 'folder'
          ? dirOf(f.folderId)
          : kind === 'selection' && dirBase.get(f.id)
            ? dirOf(f.folderId, folders[dirBase.get(f.id)!]?.parentId ?? null, false)
            : '',
      name: f.name,
      mime: f.mime,
      kind: f.kind,
      size: f.sizePlain,
      fk: toB64u(fk),
    });
    fk.fill(0);
  }
  return { title, items };
}

export type ShareSelection = { fileIds: string[]; folderIds: string[] };

export async function createShare(o: {
  kind: 'file' | 'folder' | 'selection';
  targetId: string | null;
  selection?: ShareSelection;
  title?: string;
  expiresAt: number | null;
  password: string | null;
  /** Folder links only: keep adding files that are added to the folder later. */
  live?: boolean;
}): Promise<ShareDto> {
  const { meta } = requireKeys();
  const { title, items } = await buildPayload(o.kind, o.targetId, o.selection, o.title);

  const id = newShareId();
  const sk = generateShareKey();
  const payloadEnc = await sealSharePayload(sk, id, { v: 1, title, items });
  const keyEnc = await sealShareKeyForOwner(meta, sk, id);

  let password = null;
  if (o.password) {
    const salt = randomBytes(16);
    const secret = await deriveInWorker(o.password, salt, KDF_DEFAULT_PARAMS);
    const { wrap, proof } = await sharePasswordMaterial(secret);
    password = {
      salt: toB64u(salt),
      params: KDF_DEFAULT_PARAMS,
      proofHash: toB64u(await sha256(proof)),
      skWrapped: toB64u(await wrapShareKey(wrap, sk, id)),
    };
  }

  const dto = await api.createShare({
    id,
    kind: o.kind,
    targetId: o.targetId,
    fileIds: items.map((i) => i.id),
    payloadEnc: toB64u(payloadEnc),
    keyEnc: toB64u(keyEnc),
    expiresAt: o.expiresAt,
    live: o.kind === 'folder' && o.live === true,
    password,
  });
  upsert(dto);
  return dto;
}

// ---- live folder links ----------------------------------------------------------------------

let refreshing = false;

/**
 * Live folder links follow their folder: when files appear (or leave) the folder, re-seal the
 * payload with the same key and send the new file list. Runs while TeleVault is open, because
 * only the owner's app holds the keys of new files.
 */
export async function refreshLiveShares(): Promise<void> {
  if (refreshing) return;
  refreshing = true;
  try {
    if (!useShares.getState().loaded) await loadShares();
    const { meta } = requireKeys();
    const { files, folders } = useDrive.getState();
    for (const s of useShares.getState().shares) {
      if (!s.live || s.kind !== 'folder' || !s.targetId || !folders[s.targetId]) continue;
      const now = descendants({ folders, files }, s.targetId)
        .files.filter((f) => f.trashedAt === null)
        .map((f) => f.id);
      if (now.length === 0 || now.length > SHARE_MAX_FILES) continue;
      const same = now.length === s.fileIds.length && now.every((id) => s.fileIds.includes(id));
      if (same) continue;
      const { title, items } = await buildPayload('folder', s.targetId);
      const sk = await openShareKeyForOwner(meta, fromB64u(s.keyEnc), s.id);
      const payloadEnc = toB64u(await sealSharePayload(sk, s.id, { v: 1, title, items }));
      const fileIds = items.map((i) => i.id);
      await api.putShareContent(s.id, { fileIds, payloadEnc });
      useShares.setState((st) => ({
        shares: st.shares.map((x) => (x.id === s.id ? { ...x, fileIds } : x)),
      }));
    }
  } finally {
    refreshing = false;
  }
}

/** Keep live links current as the drive changes. Returns the unsubscribe function. */
export function startLiveShareSync(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void refreshLiveShares().catch(() => undefined), 2500);
  };
  const off = useDrive.subscribe((st, prev) => {
    if (st.files !== prev.files || st.folders !== prev.folders) run();
  });
  run();
  return () => {
    clearTimeout(timer);
    off();
  };
}
