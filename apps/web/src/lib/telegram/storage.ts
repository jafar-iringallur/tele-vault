import { api } from '../api/client';
import type { PartRef, TelegramStorage } from '../pipeline/types';
import { tgRetry } from './retry';

// Bots may post about 20 messages a minute to one chat, so space uploads out.
const MIN_SEND_GAP_MS = 3000;
const PART_CACHE = 3;

let lastSend = 0;

/**
 * TelegramStorage over the Worker's bot proxy. Each part is at most ~19 MB (the Bot API cannot
 * download more than 20 MB per file), so it is handled in memory: that also makes every upload
 * and download retry safe.
 */
export class BotStorage implements TelegramStorage {
  private parts = new Map<number, Uint8Array>(); // LRU by msgId
  private inflight = new Map<number, Promise<Uint8Array>>();

  async uploadMessage(
    name: string,
    size: number,
    pieces: AsyncIterable<Uint8Array>,
    onProgress: (bytesSent: number) => void,
    signal?: AbortSignal,
  ): Promise<PartRef> {
    const body = new Uint8Array(size);
    let at = 0;
    for await (const p of pieces) {
      body.set(p, at);
      at += p.length;
    }
    if (at !== size) throw new Error(`Part has ${at} bytes, expected ${size}.`);

    const wait = lastSend + MIN_SEND_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastSend = Date.now();

    return tgRetry(
      () =>
        api.tgUpload(`/v1/tg/upload?name=${encodeURIComponent(name)}`, body, onProgress, signal),
      signal,
    );
  }

  private fetchPart(part: PartRef): Promise<Uint8Array> {
    const hit = this.parts.get(part.msgId);
    if (hit) {
      this.parts.delete(part.msgId); // refresh LRU position
      this.parts.set(part.msgId, hit);
      return Promise.resolve(hit);
    }
    let p = this.inflight.get(part.msgId);
    if (!p) {
      p = tgRetry(() => api.tgDownload(part.fileId))
        .then((bytes) => {
          this.parts.set(part.msgId, bytes);
          while (this.parts.size > PART_CACHE) this.parts.delete(this.parts.keys().next().value!);
          return bytes;
        })
        .finally(() => this.inflight.delete(part.msgId));
      this.inflight.set(part.msgId, p);
    }
    return p;
  }

  async readRange(part: PartRef, start: number, end: number): Promise<Uint8Array> {
    const bytes = await this.fetchPart(part);
    if (end > bytes.length) throw new Error('A stored file part is shorter than expected.');
    return bytes.slice(start, end);
  }

  async deleteMessages(msgIds: number[]): Promise<void> {
    for (let i = 0; i < msgIds.length; i += 40) {
      const group = msgIds.slice(i, i + 40);
      await tgRetry(() => api.tgDelete(group));
      group.forEach((id) => this.parts.delete(id));
    }
  }
}

let storage: BotStorage | null = null;

/** One storage object per page, so cached parts are shared by every download. */
export async function getStorage(): Promise<TelegramStorage> {
  storage ??= new BotStorage();
  return storage;
}

export const resetStorage = () => {
  storage = null;
};
