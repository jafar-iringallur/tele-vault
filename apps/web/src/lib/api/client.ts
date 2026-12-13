import { apiBase } from '../env';
import type {
  BatchOp,
  FileDto,
  FilePatchDto,
  FolderDto,
  FolderPatchDto,
  PublicShare,
  ShareDto,
  SyncPage,
  VaultParams,
} from './types';

export class ApiHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Seconds to wait before retrying (Telegram flood wait). */
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

function toError(status: number, json: unknown): ApiHttpError {
  const e = (json as { error?: { code?: string; message?: string; retryAfter?: number } } | null)
    ?.error;
  return new ApiHttpError(
    status,
    e?.code ?? 'error',
    e?.message ?? `HTTP ${status}`,
    e?.retryAfter,
  );
}

let bearer: string | null = null;
export const setApiToken = (t: string | null) => {
  bearer = t;
};
export const getApiToken = (): string | null => bearer;

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  token: string | null = bearer,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiHttpError(0, 'network', 'Cannot reach the server.');
  }
  const text = await res.text();
  const json = text ? (JSON.parse(text) as unknown) : null;
  if (!res.ok) {
    throw toError(res.status, json);
  }
  return json as T;
}

export interface TgCheck {
  ok: boolean;
  bot: string | null;
  channel: string | null;
  canPost: boolean;
  canDelete: boolean;
  problems: string[];
}

/** Upload with progress (fetch cannot report upload progress, XHR can). */
function uploadBytes(
  path: string,
  bytes: Uint8Array,
  onProgress: (sent: number) => void,
  signal?: AbortSignal,
): Promise<{ msgId: number; fileId: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${apiBase()}${path}`);
    if (bearer) xhr.setRequestHeader('Authorization', `Bearer ${bearer}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => onProgress(Math.min(e.loaded, bytes.length));
    xhr.onerror = () => reject(new ApiHttpError(0, 'network', 'Cannot reach the server.'));
    xhr.onabort = () => reject(new DOMException('Cancelled', 'AbortError'));
    xhr.onload = () => {
      let json: unknown = null;
      try {
        json = JSON.parse(xhr.responseText);
      } catch {
        // non-JSON error body
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(json as { msgId: number; fileId: string });
      else reject(toError(xhr.status, json));
    };
    signal?.addEventListener('abort', () => xhr.abort());
    xhr.send(bytes as unknown as XMLHttpRequestBodyInit);
  });
}

/** Share links are public: the link (and its password proof) is the credential, not the login. */
async function publicFetch(path: string, proof: string | null, signal?: AbortSignal) {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/v1/public${path}`, {
      headers: proof ? { 'X-Share-Proof': proof } : {},
      signal,
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ApiHttpError(0, 'network', 'Cannot reach the server.');
  }
  if (!res.ok) throw toError(res.status, await res.json().catch(() => null));
  return res;
}

export const api = {
  publicShare: async (id: string, proof: string | null) =>
    (await (await publicFetch(`/share/${id}`, proof)).json()) as PublicShare,
  publicPart: async (id: string, file: string, msg: number, proof: string | null) =>
    new Uint8Array(
      await (await publicFetch(`/share/${id}/part?file=${file}&msg=${msg}`, proof)).arrayBuffer(),
    ),
  shares: () => request<{ shares: ShareDto[] }>('GET', '/v1/shares'),
  createShare: (body: unknown) => request<ShareDto>('POST', '/v1/shares', body),
  putShareContent: (id: string, body: { fileIds: string[]; payloadEnc: string }) =>
    request<{ ok: true }>('PUT', `/v1/shares/${id}/content`, body),
  patchShare: (id: string, expiresAt: number | null) =>
    request<ShareDto>('PATCH', `/v1/shares/${id}`, { expiresAt }),
  deleteShare: (id: string) => request<{ ok: true }>('DELETE', `/v1/shares/${id}`),
  tgCheck: (setupSecret: string) =>
    fetch(`${apiBase()}/v1/tg/check`, { headers: { 'X-Setup-Secret': setupSecret } }).then(
      async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok) throw toError(res.status, json);
        return json as TgCheck;
      },
    ),
  tgUpload: uploadBytes,
  tgDownload: async (fileId: string, signal?: AbortSignal): Promise<Uint8Array> => {
    let res: Response;
    try {
      res = await fetch(`${apiBase()}/v1/tg/file?fileId=${encodeURIComponent(fileId)}`, {
        headers: bearer ? { Authorization: `Bearer ${bearer}` } : {},
        signal,
      });
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new ApiHttpError(0, 'network', 'Cannot reach the server.');
    }
    if (!res.ok) throw toError(res.status, await res.json().catch(() => null));
    return new Uint8Array(await res.arrayBuffer());
  },
  tgDelete: (msgIds: number[]) => request<{ ok: true }>('POST', '/v1/tg/delete', { msgIds }),
  params: () => request<VaultParams>('GET', '/v1/vault/params'),
  setup: (body: unknown) => request<{ ok: true }>('POST', '/v1/vault/setup', body),
  keys: () =>
    request<{ mkWrappedPdk: string; tgChannelId: string | null; tgAccessHash: string | null }>(
      'GET',
      '/v1/vault/keys',
    ),
  setChannel: (tgChannelId: string, tgAccessHash: string) =>
    request('PUT', '/v1/vault/channel', { tgChannelId, tgAccessHash }),
  sync: (since: number, limit = 500) =>
    request<SyncPage>('GET', `/v1/sync?since=${since}&limit=${limit}`),
  createFolder: (body: { id: string; parentId: string | null; nameEnc: string }) =>
    request<FolderDto>('POST', '/v1/folders', body),
  patchFolder: (id: string, patch: FolderPatchDto) =>
    request<FolderDto>('PATCH', `/v1/folders/${id}`, patch),
  deleteFolder: (id: string) => request('DELETE', `/v1/folders/${id}`),
  createFile: (body: Record<string, unknown>) => request<FileDto>('POST', '/v1/files', body),
  patchFile: (id: string, patch: FilePatchDto) =>
    request<FileDto>('PATCH', `/v1/files/${id}`, patch),
  deleteFile: (id: string) => request('DELETE', `/v1/files/${id}`),
  putThumb: (id: string, thumbEnc: string) =>
    request<{ ok: true }>('PUT', `/v1/files/${id}/thumb`, { thumbEnc }),
  getThumbs: (ids: string[]) =>
    request<{ thumbs: Record<string, string> }>('POST', '/v1/thumbs/get', { ids }),
  facesGet: (since: number) =>
    request<{
      rows: {
        id: string;
        kind: 'index' | 'person';
        dataEnc: string;
        deleted: boolean;
        rev: number;
      }[];
      nextSince: number;
      hasMore: boolean;
    }>('GET', `/v1/faces?since=${since}&limit=100`),
  facesPut: (
    rows: { id: string; kind: 'index' | 'person'; dataEnc: string; deleted?: boolean }[],
  ) => request<{ ok: true }>('PUT', '/v1/faces', { rows }),
  facesDeleteAll: () => request<{ ok: true }>('DELETE', '/v1/faces'),
  /** A face model, relayed by the server (see workers/api/src/routes/faces.ts). */
  faceModel: async (name: string, signal?: AbortSignal): Promise<Response> => {
    const res = await fetch(`${apiBase()}/v1/faces/model/${name}`, {
      headers: bearer ? { Authorization: `Bearer ${bearer}` } : {},
      signal,
    });
    if (!res.ok) throw toError(res.status, await res.json().catch(() => null));
    return res;
  },
  batch: (ops: BatchOp[]) => request<{ ok: true }>('POST', '/v1/batch', { ops }),
  usage: () =>
    request<{
      files: number;
      folders: number;
      thumbs: number;
      storedBytes: number;
      approxDbBytes: number;
    }>('GET', '/v1/usage'),
};
