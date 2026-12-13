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
  score: number;
}

/** Centroids are compared with this much similarity or more (cosine, 0 to 1). */
export const SUGGEST_MIN = 0.55;
/** Faces too blurry or unsure to describe a person are left out of the average. */
const MIN_BLUR = 50;
const MIN_SCORE = 0.85;
const TOP = 12;

const quality = (f: Face) =>
  Math.min(f.blur, 400) * f.score * Math.sqrt(f.box.width * f.box.height);

function centroid(faces: Face[]): Float32Array | null {
  const good = faces
    .filter((f) => f.blur >= MIN_BLUR && f.score >= MIN_SCORE)
    .sort((x, y) => quality(y) - quality(x))
    .slice(0, TOP);
  if (good.length === 0) return null;
  const c = new Float32Array(good[0]!.embedding.length);
  for (const f of good) for (let i = 0; i < c.length; i++) c[i]! += f.embedding[i]!;
  return l2Normalize(c);
}

/**
 * Pairs of groups that might be one person, best first. Two groups that are still separate had no
 * pair of faces similar enough to join (0.76), so these are the near misses: their average faces
 * are alike. Two people with different names are never suggested.
 */
export function suggestPairs(groups: SuggestGroup[], min = SUGGEST_MIN): Pair[] {
  const cs = groups.map((g) => centroid(g.faces));
  const out: Pair[] = [];
  for (let i = 0; i < groups.length; i++) {
    const a = cs[i];
    if (!a) continue;
    for (let j = i + 1; j < groups.length; j++) {
      const b = cs[j];
      if (!b) continue;
      const gi = groups[i]!;
      const gj = groups[j]!;
      if (gi.name && gj.name && gi.name.trim().toLowerCase() !== gj.name.trim().toLowerCase())
        continue;
      const score = dot(a, b);
      if (score >= min) out.push({ a: gi.key, b: gj.key, score });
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
