import { fromB64u, toB64u } from '@televault/shared';
import { FACE_INDEX_VERSION, type Face, type FaceIndex } from './types';

/** Embeddings are unit vectors, so 16-bit fixed point loses nothing that matters (cos error < 1e-4). */
const toInt16 = (v: Float32Array) => {
  const out = new Int16Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = Math.round(Math.max(-1, Math.min(1, v[i]!)) * 32767);
  return out;
};
const fromInt16 = (a: Int16Array) => {
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i]! / 32767;
  return out;
};

const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** A photo's faces as bytes (before sealing). Compact JSON; embeddings as base64 16-bit. */
export function packIndex(ix: FaceIndex): Uint8Array {
  const json = JSON.stringify({
    v: ix.version,
    w: ix.width,
    h: ix.height,
    s: ix.full ? 1 : undefined,
    f: ix.faces.map((f) => [
      f.faceID,
      [r4(f.box.x), r4(f.box.y), r4(f.box.width), r4(f.box.height)],
      f.landmarks.flatMap((p) => [r4(p.x), r4(p.y)]),
      Math.round(f.score * 1000) / 1000,
      Math.round(f.blur * 10) / 10,
      toB64u(new Uint8Array(toInt16(f.embedding).buffer)),
    ]),
  });
  return new TextEncoder().encode(json);
}

export function unpackIndex(bytes: Uint8Array, fileId: string): FaceIndex {
  const j = JSON.parse(new TextDecoder().decode(bytes)) as {
    v: number;
    w: number;
    h: number;
    s?: number;
    f: [string, number[], number[], number, number, string][];
  };
  const faces: Face[] = j.f.map(([faceID, b, l, score, blur, e]) => {
    const raw = fromB64u(e);
    return {
      faceID,
      box: { x: b[0]!, y: b[1]!, width: b[2]!, height: b[3]! },
      landmarks: Array.from({ length: 5 }, (_, i) => ({ x: l[2 * i]!, y: l[2 * i + 1]! })),
      score,
      blur,
      embedding: fromInt16(new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))),
    };
  });
  return { fileId, version: j.v ?? FACE_INDEX_VERSION, width: j.w, height: j.h, full: j.s === 1, faces };
}

/** A person the user named (or merged). Synced, sealed. Face ids tie it to the local clusters. */
export interface Person {
  id: string;
  name: string;
  faceIDs: string[];
  /** Faces the user said are not this person. */
  rejected: string[];
  hidden: boolean;
  cover: string | null;
}

export const packPerson = (p: Person) => new TextEncoder().encode(JSON.stringify(p));
export const unpackPerson = (b: Uint8Array): Person => {
  const p = JSON.parse(new TextDecoder().decode(b)) as Partial<Person> & { id: string };
  return {
    id: p.id,
    name: p.name ?? '',
    faceIDs: p.faceIDs ?? [],
    rejected: p.rejected ?? [],
    hidden: !!p.hidden,
    cover: p.cover ?? null,
  };
};
