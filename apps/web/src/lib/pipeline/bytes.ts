/** Async-iterate a ReadableStream (Safari has no native async iteration on streams). */
export async function* streamToAsync(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const r = await reader.read();
      if (r.done) return;
      yield r.value;
    }
  } finally {
    reader.releaseLock();
  }
}

/** Pulls exact byte counts out of a stream, so one encrypted stream can feed several messages. */
export class ByteSource {
  private it: AsyncIterator<Uint8Array>;
  private buf: Uint8Array = new Uint8Array(0);

  constructor(source: AsyncIterable<Uint8Array>) {
    this.it = source[Symbol.asyncIterator]();
  }

  async *take(n: number): AsyncGenerator<Uint8Array> {
    let left = n;
    while (left > 0) {
      if (this.buf.length === 0) {
        const r = await this.it.next();
        if (r.done) throw new Error('stream ended early');
        this.buf = r.value;
        continue;
      }
      const k = Math.min(left, this.buf.length);
      yield this.buf.subarray(0, k);
      this.buf = this.buf.subarray(k);
      left -= k;
    }
  }
}

/** Re-slice pieces into fixed-size blocks (the last one may be shorter). */
export async function* reslice(
  source: AsyncIterable<Uint8Array>,
  blockSize: number,
): AsyncGenerator<Uint8Array> {
  let parts: Uint8Array[] = [];
  let len = 0;
  const flush = (n: number): Uint8Array => {
    const out = new Uint8Array(n);
    let at = 0;
    while (at < n) {
      const head = parts[0]!;
      const k = Math.min(n - at, head.length);
      out.set(head.subarray(0, k), at);
      at += k;
      if (k === head.length) parts.shift();
      else parts[0] = head.subarray(k);
    }
    len -= n;
    return out;
  };
  for await (const piece of source) {
    if (piece.length === 0) continue;
    parts.push(piece);
    len += piece.length;
    while (len >= blockSize) yield flush(blockSize);
  }
  if (len > 0) yield flush(len);
  parts = [];
}

/** Run async tasks with bounded concurrency, preserving no order; rejects on first failure. */
export async function pool<T>(
  items: AsyncIterable<T> | Iterable<T>,
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  const running = new Set<Promise<void>>();
  let failure: unknown;
  let failed = false;
  for await (const item of items) {
    if (failed) break;
    const p: Promise<void> = worker(item).then(
      () => void running.delete(p),
      (e) => {
        failed = true;
        failure = e;
        running.delete(p);
      },
    );
    running.add(p);
    if (running.size >= limit) await Promise.race(running);
  }
  await Promise.all(running);
  if (failed) throw failure;
}
