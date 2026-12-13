// Derived from Ente Photos (AGPL-3.0): web/packages/new/photos/services/ml/cluster.ts
import { direction } from './align';
import { dot } from './math';
import type { Face, FaceIndex } from './types';

/** A group of faces believed to be one person. */
export interface Cluster {
  id: string;
  faceIDs: string[];
}

const MIN_BLUR = 10;
const MIN_SCORE = 0.8;
/** Two faces are the same person when their cosine similarity reaches this. */
const THRESHOLD = 0.76;
/** Blurry, turned or low-confidence faces must match more closely. */
const STRICT_THRESHOLD = 0.84;

const isBad = (f: Face, w: number, h: number) =>
  f.blur < 50 ||
  (f.blur < 200 && f.score < 0.85) ||
  direction(f.landmarks.map((p) => ({ x: p.x * w, y: p.y * h }))) !== 'straight';

interface Item {
  id: string;
  v: Float32Array;
  bad: boolean;
  time: number;
}

let counter = 0;
const newId = () =>
  `cluster_${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * Adds faces to clusters. Existing clusters are kept; each new face joins the cluster of its
 * single most similar earlier face if that is similar enough, otherwise it starts a new cluster.
 * `time` orders photos (newest first gives the best results).
 */
export async function clusterFaces(
  indexes: FaceIndex[],
  existing: Cluster[],
  time: (fileId: string) => number,
): Promise<{ clusters: Cluster[]; changed: Set<string> }> {
  const clusters = existing.map((c) => ({ ...c, faceIDs: [...c.faceIDs] }));
  const clusterOf = new Map<string, number>();
  clusters.forEach((c, i) => c.faceIDs.forEach((f) => clusterOf.set(f, i)));

  const items: Item[] = [];
  for (const ix of indexes) {
    for (const f of ix.faces) {
      if (f.blur <= MIN_BLUR || f.score <= MIN_SCORE) continue;
      items.push({
        id: f.faceID,
        v: f.embedding,
        bad: isBad(f, ix.width, ix.height),
        time: time(ix.fileId),
      });
    }
  }
  items.sort((a, b) => b.time - a.time);
  // Faces already in a cluster first: matching only looks backwards.
  const known = items.filter((i) => clusterOf.has(i.id));
  const fresh = items.filter((i) => !clusterOf.has(i.id));
  const all = known.concat(fresh);
  const changed = new Set<string>();

  for (let i = known.length; i < all.length; i++) {
    if (i % 48 === 0) await new Promise((r) => setTimeout(r)); // keep the UI responsive
    const fi = all[i]!;
    let best = -1;
    let bestSim = 0;
    for (let j = i - 1; j >= 0; j--) {
      const fj = all[j]!;
      const sim = dot(fi.v, fj.v);
      if (sim <= bestSim) continue;
      if (sim < (fj.bad ? STRICT_THRESHOLD : THRESHOLD)) continue;
      if (!clusterOf.has(fj.id)) continue;
      best = j;
      bestSim = sim;
    }
    if (best >= 0) {
      const ci = clusterOf.get(all[best]!.id)!;
      clusters[ci]!.faceIDs.push(fi.id);
      clusterOf.set(fi.id, ci);
      changed.add(clusters[ci]!.id);
    } else {
      clusters.push({ id: newId(), faceIDs: [fi.id] });
      clusterOf.set(fi.id, clusters.length - 1);
      changed.add(clusters[clusters.length - 1]!.id);
    }
  }
  return { clusters, changed };
}
