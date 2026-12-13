// Derived from Ente Photos (AGPL-3.0): rust/crates/ml/src/face/align.rs
import type { Detection } from './detect';
import type { Point, RgbImage } from './types';

export const FACE_SIZE = 112;

/** Where the five landmarks sit in a perfectly aligned 112x112 face (MobileFaceNet's convention). */
const IDEAL: Point[] = [
  { x: 38.2946, y: 51.6963 },
  { x: 73.5318, y: 51.5014 },
  { x: 56.0252, y: 71.7366 },
  { x: 41.5493, y: 92.3655 },
  { x: 70.7299, y: 92.2041 },
];

const GRAY = 114;

/**
 * Best rotation, scale and shift that carries the photo's five landmarks onto the ideal ones
 * (least squares, no mirroring). Returns the map from photo pixels to face pixels.
 */
export function similarity(src: Point[]): { a: number; b: number; tx: number; ty: number } | null {
  const n = src.length;
  const sm = { x: src.reduce((s, p) => s + p.x, 0) / n, y: src.reduce((s, p) => s + p.y, 0) / n };
  const dm = {
    x: IDEAL.reduce((s, p) => s + p.x, 0) / n,
    y: IDEAL.reduce((s, p) => s + p.y, 0) / n,
  };
  let re = 0;
  let im = 0;
  let varSrc = 0;
  for (let i = 0; i < n; i++) {
    const sx = src[i]!.x - sm.x;
    const sy = src[i]!.y - sm.y;
    const dx = IDEAL[i]!.x - dm.x;
    const dy = IDEAL[i]!.y - dm.y;
    re += sx * dx + sy * dy; // conj(s) * d
    im += sx * dy - sy * dx;
    varSrc += sx * sx + sy * sy;
  }
  if (varSrc < 1e-9) return null;
  const a = re / varSrc; // scale * cos(theta)
  const b = im / varSrc; // scale * sin(theta)
  return { a, b, tx: dm.x - (a * sm.x - b * sm.y), ty: dm.y - (b * sm.x + a * sm.y) };
}

/** Cuts the face out, straightened to 112x112 (bilinear). Missing areas are filled with grey. */
export function warpFace(
  img: RgbImage,
  t: { a: number; b: number; tx: number; ty: number },
): Uint8Array {
  const out = new Uint8Array(FACE_SIZE * FACE_SIZE * 3).fill(GRAY);
  const det = t.a * t.a + t.b * t.b;
  for (let y = 0; y < FACE_SIZE; y++) {
    for (let x = 0; x < FACE_SIZE; x++) {
      // invert: src = R^-1 (dst - t) / s
      const px = x - t.tx;
      const py = y - t.ty;
      const sx = (t.a * px + t.b * py) / det;
      const sy = (-t.b * px + t.a * py) / det;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      if (x0 < 0 || y0 < 0 || x0 + 1 >= img.width || y0 + 1 >= img.height) continue;
      const fx = sx - x0;
      const fy = sy - y0;
      for (let c = 0; c < 3; c++) {
        const p = (y0 * img.width + x0) * 3 + c;
        const q = p + img.width * 3;
        out[(y * FACE_SIZE + x) * 3 + c] = Math.round(
          img.data[p]! * (1 - fx) * (1 - fy) +
            img.data[p + 3]! * fx * (1 - fy) +
            img.data[q]! * (1 - fx) * fy +
            img.data[q + 3]! * fx * fy,
        );
      }
    }
  }
  return out;
}

/** Channel-last floats in [-1, 1], as MobileFaceNet expects. */
export function faceTensor(rgb: Uint8Array): Float32Array {
  const t = new Float32Array(rgb.length);
  for (let i = 0; i < rgb.length; i++) t[i] = rgb[i]! / 127.5 - 1;
  return t;
}

export type Direction = 'left' | 'right' | 'straight';

/** Which way the face is turned, from the landmarks (in photo pixels). */
export function direction(lm: Point[]): Direction {
  const [le, re, nose, lm0, rm] = lm as [Point, Point, Point, Point, Point];
  const eyeDx = Math.abs(re.x - le.x);
  const eyeDy = Math.abs(re.y - le.y);
  const mouthDy = Math.abs(rm.y - lm0.y);
  const upright =
    Math.max(le.y, re.y) + 0.5 * eyeDy < nose.y && nose.y + 0.5 * mouthDy < Math.min(lm0.y, rm.y);
  const outLeft = nose.x < Math.min(le.x, re.x) && nose.x < Math.min(lm0.x, rm.x);
  const outRight = nose.x > Math.max(le.x, re.x) && nose.x > Math.max(lm0.x, rm.x);
  const nearLeft = Math.abs(nose.x - le.x) < 0.2 * eyeDx;
  const nearRight = Math.abs(nose.x - re.x) < 0.2 * eyeDx;
  if (outLeft || (upright && nearLeft)) return 'left';
  if (outRight || (upright && nearRight)) return 'right';
  return 'straight';
}

/** Sharpness of the aligned face: variance of its Laplacian, over the central columns. */
export function blurScore(rgb: Uint8Array, dir: Direction): number {
  const n = FACE_SIZE;
  const gray = new Int32Array(n * n);
  for (let i = 0; i < n * n; i++)
    gray[i] = Math.min(
      255,
      Math.max(
        0,
        Math.round(0.299 * rgb[i * 3]! + 0.587 * rgb[i * 3 + 1]! + 0.114 * rgb[i * 3 + 2]!),
      ),
    );
  const REMOVE = 56;
  const pc = n + 2 - REMOVE;
  const pr = n + 2;
  const p = new Int32Array(pr * pc);
  const start = dir === 'straight' ? REMOVE / 2 : dir === 'left' ? REMOVE : 0;
  const copy = pc - 2;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < copy; j++) p[(i + 1) * pc + (j + 1)] = gray[i * n + j + start]!;
  for (let c = 0; c < copy; c++) {
    p[1 + c] = p[2 * pc + 1 + c]!;
    p[(n + 1) * pc + 1 + c] = p[(n - 1) * pc + 1 + c]!;
  }
  for (let r = 0; r < pr; r++) {
    p[r * pc] = p[r * pc + 2]!;
    p[r * pc + pc - 1] = p[r * pc + pc - 3]!;
  }
  const rows = pr - 2;
  const cols = pc - 2;
  const lap = new Float64Array(rows * cols);
  let mean = 0;
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      const v =
        p[i * pc + j + 1]! +
        p[(i + 1) * pc + j]! -
        4 * p[(i + 1) * pc + j + 1]! +
        p[(i + 1) * pc + j + 2]! +
        p[(i + 2) * pc + j + 1]!;
      lap[i * cols + j] = v;
      mean += v;
    }
  mean /= rows * cols;
  let variance = 0;
  for (const v of lap) variance += (v - mean) * (v - mean);
  variance /= rows * cols;
  return Number.isFinite(variance) ? variance : 11;
}

/** Face id: the photo id plus five-digit fractions of the box corners. */
export function faceId(fileId: string, d: Detection): string {
  const seg = (v: number) => Math.min(0.999999, Math.max(0, v)).toFixed(5).split('.')[1]!;
  const { x, y, width, height } = d.box;
  return `${fileId}_${seg(x)}_${seg(y)}_${seg(x + width)}_${seg(y + height)}`;
}
