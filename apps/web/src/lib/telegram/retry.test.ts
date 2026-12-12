import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiHttpError } from '../api/client';
import { tgRetry, useFlood } from './retry';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('tgRetry', () => {
  it('returns on success without waiting', async () => {
    expect(await tgRetry(async () => 7)).toBe(7);
  });

  it('pauses for flood_wait, shows a countdown, and does not use up attempts', async () => {
    let calls = 0;
    const p = tgRetry(async () => {
      calls++;
      if (calls <= 10) throw new ApiHttpError(429, 'flood_wait', 'slow down', 5);
      return 'ok';
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(useFlood.getState().until).not.toBeNull();
    await vi.advanceTimersByTimeAsync(6_000 * 10);
    expect(await p).toBe('ok');
    expect(calls).toBe(11);
    expect(useFlood.getState().until).toBeNull();
  });

  it('backs off 1 s, 2 s, 4 s on network errors', async () => {
    let calls = 0;
    const p = tgRetry(async () => {
      calls++;
      if (calls < 4) throw new ApiHttpError(0, 'network', 'down');
      return 'ok';
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls).toBe(2);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls).toBe(3);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(await p).toBe('ok');
  });

  it('gives up after 8 attempts', async () => {
    let calls = 0;
    const p = tgRetry(async () => {
      calls++;
      throw new ApiHttpError(503, 'unavailable', 'x');
    });
    const caught = p.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(await caught).toBeInstanceOf(ApiHttpError);
    expect(calls).toBe(8);
  });

  it('does not retry definite refusals from Telegram, bad requests, or auth errors', async () => {
    for (const err of [
      new ApiHttpError(502, 'telegram_error', 'chat not found'),
      new ApiHttpError(400, 'invalid_request', 'bad'),
      new ApiHttpError(401, 'unauthorized', 'no'),
      new ApiHttpError(503, 'not_configured', 'set TG_BOT_TOKEN'),
    ]) {
      let calls = 0;
      await expect(
        tgRetry(async () => {
          calls++;
          throw err;
        }),
      ).rejects.toBe(err);
      expect(calls).toBe(1);
    }
  });

  it('stops waiting when cancelled', async () => {
    const ctrl = new AbortController();
    const p = tgRetry(async () => {
      throw new ApiHttpError(0, 'network', 'down');
    }, ctrl.signal);
    const caught = p.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(0);
    ctrl.abort();
    await vi.advanceTimersByTimeAsync(10);
    expect(await caught).toBeDefined();
  });
});
