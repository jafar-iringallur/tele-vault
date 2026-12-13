import { dot, l2Normalize } from './math';
import type { Face } from './types';

/** A group of faces as the suggestion step sees it. */
export interface SuggestGroup {
  key: string;
  name: string;
  faces: Face[];
}

export interface Pair {
  a: string;
  b: string;
  /** What the pair is ranked by: the two measures below, averaged. */
  score: number;
  /** How alike the groups' average faces are. */
  centroid: number;
  /** How alike the best matching faces across the groups are (average of the top three). */
  pair: number;
}

/** Both measures must reach these (cosine similarity, 0 to 1) before a pair is suggested. */
export const SUGGEST_CENTROID = 0.68;
export const SUGGEST_PAIR = 0.64;
/** Only clear, confident faces describe a person; blurry or unsure ones inflate similarity. */
const MIN_BLUR = 100;
const MIN_SCORE = 0.9;
const TOP = 10;
/** A group needs this many clear faces, or its average is too easily thrown off. */
const MIN_FACES = 3;

const quality = (f: Face) =>
  Math.min(f.blur, 400) * f.score * Math.sqrt(f.box.width * f.box.height);

const clear = (faces: Face[]): Face[] =>
  faces
    .filter((f) => f.blur >= MIN_BLUR && f.score >= MIN_SCORE)
    .sort((x, y) => quality(y) - quality(x))
    .slice(0, TOP);

function centroid(faces: Face[]): Float32Array {
  const c = new Float32Array(faces[0]!.embedding.length);
  for (const f of faces) for (let i = 0; i < c.length; i++) c[i]! += f.embedding[i]!;
  return l2Normalize(c);
}

/** Average of the three highest face-to-face similarities between two groups. */
function topPairs(a: Face[], b: Face[]): number {
  const sims: number[] = [];
  for (const x of a) for (const y of b) sims.push(dot(x.embedding, y.embedding));
  sims.sort((p, q) => q - p);
  const top = sims.slice(0, 3);
  return top.reduce((s, v) => s + v, 0) / top.length;
}

/**
 * Pairs of groups that might be one person, best first. Two groups that are still separate had no
 * pair of faces similar enough to join, so these are near misses. Both the average faces and the
 * best matching faces must be alike. Two people with different names are never suggested.
 * `bar` raises the requirement (the app raises it when the user keeps answering "no").
 */
export function suggestPairs(groups: SuggestGroup[], bar = 0): Pair[] {
  const prepared = groups.map((g) => {
    const faces = clear(g.faces);
    return faces.length >= MIN_FACES ? { g, faces, c: centroid(faces) } : null;
  });
  const out: Pair[] = [];
  for (let i = 0; i < prepared.length; i++) {
    const a = prepared[i];
    if (!a) continue;
    for (let j = i + 1; j < prepared.length; j++) {
      const b = prepared[j];
      if (!b) continue;
      if (a.g.name && b.g.name && a.g.name.trim().toLowerCase() !== b.g.name.trim().toLowerCase())
        continue;
      const centroidSim = dot(a.c, b.c);
      if (centroidSim < Math.max(SUGGEST_CENTROID, bar)) continue;
      const pair = topPairs(a.faces, b.faces);
      if (pair < Math.max(SUGGEST_PAIR, bar - 0.04)) continue;
      out.push({
        a: a.g.key,
        b: b.g.key,
        score: (centroidSim + pair) / 2,
        centroid: centroidSim,
        pair,
      });
    }
  }
  return out.sort((x, y) => y.score - x.score);
}

/** The faces that stand for a group when remembering "these are not the same". */
export const anchorsOf = (faces: Face[]): string[] =>
  [...faces]
    .sort((x, y) => quality(y) - quality(x))
    .slice(0, 6)
    .map((f) => f.faceID);
