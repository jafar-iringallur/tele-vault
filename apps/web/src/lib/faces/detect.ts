// Derived from Ente Photos (AGPL-3.0): rust/crates/ml/src/{preprocess,postprocess,face/detect}.rs
import { iou, resizeBilinear } from './math';
import type { Box, Point, RgbImage } from './types';

export const YOLO_SIZE = 640;
const PAD = 114 / 255;
const IOU_THRESHOLD = 0.4;
const MIN_SCORE = 0.5;
const MAX_FACES = 100;
const ROW = 16;

export interface Letterbox {
  tensor: Float32Array;
  scaledW: number;
  scaledH: number;
  padLeft: number;
  padTop: number;
}

/** Fits the photo into 640x640 keeping its shape, padding with grey, as channel-first floats. */
export function letterbox(img: RgbImage): Letterbox {
  const scale = Math.min(YOLO_SIZE / img.width, YOLO_SIZE / img.height);
  const scaledW = Math.min(YOLO_SIZE, Math.max(1, Math.round(img.width * scale)));
  const scaledH = Math.min(YOLO_SIZE, Math.max(1, Math.round(img.height * scale)));
  const resized = resizeBilinear(img, scaledW, scaledH);
  const padLeft = Math.floor((YOLO_SIZE - scaledW) / 2);
  const padTop = Math.floor((YOLO_SIZE - scaledH) / 2);
  const plane = YOLO_SIZE * YOLO_SIZE;
  const tensor = new Float32Array(3 * plane).fill(PAD);
  for (let y = 0; y < scaledH; y++) {
    for (let x = 0; x < scaledW; x++) {
      const s = (y * scaledW + x) * 3;
      const d = (y + padTop) * YOLO_SIZE + (x + padLeft);
      tensor[d] = resized[s]! / 255;
      tensor[d + plane] = resized[s + 1]! / 255;
      tensor[d + 2 * plane] = resized[s + 2]! / 255;
    }
  }
  return { tensor, scaledW, scaledH, padLeft, padTop };
}

export interface Detection {
  box: Box;
  landmarks: Point[];
  score: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Turns the detector's raw rows into faces in photo coordinates (0 to 1), duplicates removed. */
export function decodeDetections(out: Float32Array, lb: Letterbox): Detection[] {
  const ox = (x: number) => clamp01((x * YOLO_SIZE - lb.padLeft) / lb.scaledW);
  const oy = (y: number) => clamp01((y * YOLO_SIZE - lb.padTop) / lb.scaledH);
  const found: Detection[] = [];
  for (let i = 0; i + ROW <= out.length; i += ROW) {
    const score = out[i + 4]!;
    if (score < MIN_SCORE) continue;
    const cx = out[i]!;
    const cy = out[i + 1]!;
    const w = out[i + 2]!;
    const h = out[i + 3]!;
    const x1 = ox((cx - w / 2) / YOLO_SIZE);
    const y1 = oy((cy - h / 2) / YOLO_SIZE);
    const x2 = ox((cx + w / 2) / YOLO_SIZE);
    const y2 = oy((cy + h / 2) / YOLO_SIZE);
    const landmarks: Point[] = [];
    for (let k = 0; k < 5; k++)
      landmarks.push({
        x: ox(out[i + 5 + 2 * k]! / YOLO_SIZE),
        y: oy(out[i + 6 + 2 * k]! / YOLO_SIZE),
      });
    found.push({ score, box: { x: x1, y: y1, width: x2 - x1, height: y2 - y1 }, landmarks });
  }
  found.sort((a, b) => b.score - a.score);
  const kept: Detection[] = [];
  for (const d of found) {
    if (kept.some((k) => iou(k.box, d.box) >= IOU_THRESHOLD)) continue;
    kept.push(d);
    if (kept.length === MAX_FACES) break;
  }
  return kept;
}
