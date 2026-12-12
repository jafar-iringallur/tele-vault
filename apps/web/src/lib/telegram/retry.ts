import { create } from 'zustand';
import { ApiHttpError } from '../api/client';

/** Shown as "Telegram asked us to slow down" with a countdown. */
export const useFlood = create<{ until: number | null }>(() => ({ until: null }));

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('Cancelled', 'AbortError'));
    });
  });

async function waitFlood(seconds: number, signal?: AbortSignal) {
  const ms = (seconds + 1) * 1000;
  useFlood.setState({ until: Date.now() + ms });
  try {
    await sleep(ms, signal);
  } finally {
    useFlood.setState({ until: null });
  }
}

/**
 * Wrap every call that reaches Telegram through the Worker:
 *  - flood_wait (HTTP 429 with retryAfter): pause, then retry, without using up attempts
 *  - network errors and 5xx: back off 1 s, 2 s, 4 s ... capped at 60 s, up to 8 attempts
 *  - everything else (bad request, bad token, not configured): fail at once
 */
export async function tgRetry<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (e) {
      if (signal?.aborted || !(e instanceof ApiHttpError)) throw e;
      if (e.status === 429 && e.code === 'flood_wait') {
        await waitFlood(e.retryAfter ?? 30, signal);
        continue;
      }
      // Server-side answers that retrying cannot change.
      const definite = e.code === 'telegram_error' || e.code === 'not_configured';
      const transient = e.status === 0 || e.status >= 500;
      if (!transient || definite || ++attempt >= 8) throw e;
      await sleep(Math.min(60_000, 1000 * 2 ** (attempt - 1)), signal);
    }
  }
}
