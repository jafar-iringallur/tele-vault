import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CHUNK_SIZE,
  ENC_CHUNK_SIZE,
  GCM_TAG_SIZE,
  HEADER_SIZE,
  MAX_CHUNKS_PER_PART,
  TG_BOT_DOWNLOAD_LIMIT,
  TG_MAX_FILE_BYTES,
} from '../constants';
import { concat, randomBytes, timingSafeEqual } from './bytes';
import {
  chunkCountFor,
  chunkIndexForPlainOffset,
  chunkOffset,
  decryptBuffer,
  decryptFileStream,
  encryptBuffer,
  encryptFileStream,
  encryptedSizeFor,
  parseHeader,
  planParts,
  writeHeader,
} from './format';
import { importFileKey } from './keys';

// vitest's toEqual on multi-MB typed arrays is ~1 s/MB, so compare big buffers with timingSafeEqual.
const same = timingSafeEqual;
const fileId = () => randomBytes(16);
const newKey = () => importFileKey(randomBytes(32));

function pattern(n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (i * 31 + 7) & 0xff;
  return out;
}

describe('header', () => {
  it('round-trips and is 32 bytes', () => {
    const prefix = randomBytes(8);
    const h = writeHeader(prefix);
    expect(h.length).toBe(HEADER_SIZE);
    expect(Array.from(h.subarray(0, 4))).toEqual([0x54, 0x56, 0x4c, 0x54]);
    const parsed = parseHeader(h);
    expect(parsed.version).toBe(1);
    expect(parsed.chunkSize).toBe(CHUNK_SIZE);
    expect(parsed.noncePrefix).toEqual(prefix);
  });

  it('rejects bad magic, version, chunk size and reserved bytes', () => {
    const good = writeHeader(randomBytes(8));
    const mutate = (i: number, v: number) => {
      const c = good.slice();
      c[i] = v;
      return c;
    };
    expect(() => parseHeader(mutate(0, 0))).toThrow(/magic/);
    expect(() => parseHeader(mutate(4, 2))).toThrow(/version/);
    expect(() => parseHeader(mutate(6, 1))).toThrow(/reserved/);
    expect(() => parseHeader(mutate(30, 1))).toThrow(/reserved/);
    expect(() => parseHeader(mutate(9, 1))).toThrow(/chunk size/);
    expect(() => parseHeader(good.subarray(0, 31))).toThrow(/truncated/);
  });
});

describe('offset math', () => {
  it('computes chunk counts and sizes', () => {
    expect(chunkCountFor(0)).toBe(1);
    expect(chunkCountFor(1)).toBe(1);
    expect(chunkCountFor(CHUNK_SIZE)).toBe(1);
    expect(chunkCountFor(CHUNK_SIZE + 1)).toBe(2);
    expect(ENC_CHUNK_SIZE).toBe(1_048_592);
    expect(encryptedSizeFor(0)).toBe(HEADER_SIZE + GCM_TAG_SIZE);
    expect(chunkOffset(0)).toBe(32);
    expect(chunkOffset(3)).toBe(32 + 3 * 1_048_592);
    expect(chunkIndexForPlainOffset(CHUNK_SIZE - 1)).toBe(0);
    expect(chunkIndexForPlainOffset(CHUNK_SIZE)).toBe(1);
  });

  it('planParts keeps small files in one part', () => {
    const plan = planParts(5 * CHUNK_SIZE + 10);
    expect(plan.parts).toHaveLength(1);
    expect(plan.parts[0]!.size).toBe(plan.encSize);
  });

  it('planParts splits large files at chunk boundaries and sums to the encrypted size', () => {
    for (const plain of [19_900_000, 20_000_000, 50_000_000, 3_000_000_123]) {
      const plan = planParts(plain);
      expect(plan.encSize).toBe(encryptedSizeFor(plain));
      expect(plan.parts.reduce((s, p) => s + p.size, 0)).toBe(plan.encSize);
      expect(plan.parts.reduce((s, p) => s + p.chunkCount, 0)).toBe(plan.chunkCount);
      let next = 0;
      for (const p of plan.parts) {
        expect(p.firstChunk).toBe(next);
        // Every part must stay under the Bot API download limit (getFile: 20 MB).
        expect(p.size).toBeLessThanOrEqual(TG_BOT_DOWNLOAD_LIMIT);
        if (plan.encSize > TG_MAX_FILE_BYTES)
          expect(p.chunkCount).toBeLessThanOrEqual(MAX_CHUNKS_PER_PART);
        next += p.chunkCount;
      }
    }
    expect(planParts(50_000_000).parts.length).toBe(3);
  });

  it('planParts: images and other small files are a single message', () => {
    expect(planParts(5 * CHUNK_SIZE + 10).parts).toHaveLength(1);
    expect(planParts(0).parts).toHaveLength(1);
    // 19 chunks fit in one part (19,923,280 bytes); the 20th pushes it over the limit.
    expect(planParts(19 * CHUNK_SIZE).parts).toHaveLength(1);
    expect(planParts(19 * CHUNK_SIZE).encSize).toBeLessThanOrEqual(TG_MAX_FILE_BYTES);
    expect(planParts(20 * CHUNK_SIZE).parts).toHaveLength(2);
  });
});

describe('file round-trip', () => {
  const sizes = [
    0,
    1,
    CHUNK_SIZE - 1,
    CHUNK_SIZE,
    CHUNK_SIZE + 1,
    2 * CHUNK_SIZE,
    2 * CHUNK_SIZE + 17,
    3 * CHUNK_SIZE - 1,
  ];

  it.each(sizes)('size %i is byte-exact and has the planned encrypted size', async (size) => {
    const key = await newKey();
    const id = fileId();
    const data = pattern(size);
    const enc = await encryptBuffer(key, id, data);
    expect(enc.length).toBe(encryptedSizeFor(size));
    const dec = await decryptBuffer(key, id, enc);
    expect(same(dec, data)).toBe(true);
  });

  it('is independent of how the input and output are split into pieces', async () => {
    const key = await newKey();
    const id = fileId();
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 3 * CHUNK_SIZE + 5 }),
        fc.integer({ min: 4096, max: 700_000 }),
        fc.integer({ min: 4096, max: 900_000 }),
        async (size, inPiece, outPiece) => {
          const data = pattern(size);
          const pieces: Uint8Array[] = [];
          for (let i = 0; i < data.length; i += inPiece) pieces.push(data.subarray(i, i + inPiece));
          const encParts: Uint8Array[] = [];
          for await (const p of encryptFileStream({ fileKey: key, fileId: id, source: pieces }))
            encParts.push(p);
          const enc = concat(...encParts);
          const encPieces: Uint8Array[] = [];
          for (let i = 0; i < enc.length; i += outPiece)
            encPieces.push(enc.subarray(i, i + outPiece));
          const out: Uint8Array[] = [];
          for await (const p of decryptFileStream({ fileKey: key, fileId: id, source: encPieces }))
            out.push(p);
          expect(same(concat(...out), data)).toBe(true);
        },
      ),
      { numRuns: 12 },
    );
  });

  it('uses a different nonce prefix and ciphertext each time', async () => {
    const key = await newKey();
    const id = fileId();
    const data = pattern(1000);
    const a = await encryptBuffer(key, id, data);
    const b = await encryptBuffer(key, id, data);
    expect(a).not.toEqual(b);
  });
});

describe('tampering is always detected', () => {
  async function setup(plainSize = 3 * CHUNK_SIZE + 123) {
    const key = await newKey();
    const id = fileId();
    const data = pattern(plainSize);
    const enc = await encryptBuffer(key, id, data);
    return { key, id, data, enc };
  }

  const chunkAt = (enc: Uint8Array, i: number) =>
    enc.slice(chunkOffset(i), Math.min(enc.length, chunkOffset(i + 1)));

  it('flipping a byte in any chunk body fails', async () => {
    const { key, id, enc } = await setup();
    for (const pos of [HEADER_SIZE, HEADER_SIZE + 5000, chunkOffset(1) + 1, chunkOffset(3) + 10]) {
      const bad = enc.slice();
      bad[pos]! ^= 0x01;
      await expect(decryptBuffer(key, id, bad)).rejects.toThrow(/authentication|tampered|corrupt/i);
    }
  });

  it('flipping a byte in the tag fails', async () => {
    const { key, id, enc } = await setup();
    const bad = enc.slice();
    bad[chunkOffset(1) - 1]! ^= 0x80; // last byte of chunk 0 (its tag)
    await expect(decryptBuffer(key, id, bad)).rejects.toThrow(/chunk 0/);
  });

  it('changing the nonce prefix in the header fails', async () => {
    const { key, id, enc } = await setup();
    const bad = enc.slice();
    bad[12]! ^= 0x01;
    await expect(decryptBuffer(key, id, bad)).rejects.toThrow(/chunk 0/);
  });

  it('swapping two chunks fails (index is bound into the IV and AAD)', async () => {
    const { key, id, enc } = await setup();
    const c1 = chunkAt(enc, 1);
    const c2 = chunkAt(enc, 2);
    expect(c1.length).toBe(c2.length);
    const bad = concat(enc.subarray(0, chunkOffset(1)), c2, c1, enc.subarray(chunkOffset(3)));
    await expect(decryptBuffer(key, id, bad)).rejects.toThrow(/chunk 1/);
  });

  it('dropping the last chunk fails (isLast flag)', async () => {
    const { key, id, enc } = await setup();
    const truncated = enc.subarray(0, chunkOffset(3));
    await expect(decryptBuffer(key, id, truncated)).rejects.toThrow(/chunk 2/);
  });

  it('dropping a middle chunk fails', async () => {
    const { key, id, enc } = await setup();
    const bad = concat(enc.subarray(0, chunkOffset(1)), enc.subarray(chunkOffset(2)));
    await expect(decryptBuffer(key, id, bad)).rejects.toThrow(/chunk 1/);
  });

  it('truncating inside the last chunk fails', async () => {
    const { key, id, enc } = await setup();
    await expect(decryptBuffer(key, id, enc.subarray(0, enc.length - 1))).rejects.toThrow();
  });

  it('appending extra bytes fails', async () => {
    const { key, id, enc } = await setup();
    await expect(decryptBuffer(key, id, concat(enc, new Uint8Array([1])))).rejects.toThrow();
  });

  it('the wrong file id fails (file id is bound into the AAD)', async () => {
    const { key, enc } = await setup(1000);
    await expect(decryptBuffer(key, fileId(), enc)).rejects.toThrow(/chunk 0/);
  });

  it('the wrong key fails', async () => {
    const { id, enc } = await setup(1000);
    await expect(decryptBuffer(await newKey(), id, enc)).rejects.toThrow(/chunk 0/);
  });

  it('a file with no chunk body (header only) fails', async () => {
    const { key, id, enc } = await setup(10);
    await expect(decryptBuffer(key, id, enc.subarray(0, HEADER_SIZE))).rejects.toThrow();
  });

  it('an empty file truncated to header + 0 bytes cannot be passed off as valid', async () => {
    const key = await newKey();
    const id = fileId();
    const enc = await encryptBuffer(key, id, new Uint8Array(0));
    expect(enc.length).toBe(HEADER_SIZE + GCM_TAG_SIZE);
    await expect(decryptBuffer(key, id, enc.subarray(0, HEADER_SIZE))).rejects.toThrow();
  });

  it('never yields plaintext of a chunk that failed to authenticate', async () => {
    const { key, id, enc } = await setup();
    const bad = enc.slice();
    bad[chunkOffset(2) + 3]! ^= 0xff;
    const yielded: number[] = [];
    await expect(
      (async () => {
        for await (const p of decryptFileStream({ fileKey: key, fileId: id, source: [bad] }))
          yielded.push(p.length);
      })(),
    ).rejects.toThrow();
    expect(yielded).toEqual([CHUNK_SIZE, CHUNK_SIZE]); // chunks 0 and 1 only
  });
});
