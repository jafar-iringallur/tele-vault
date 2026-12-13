// Derived from Ente Photos (AGPL-3.0), see NOTICE.
import type * as Ort from 'onnxruntime-web';
import { blurScore, direction, faceId, faceTensor, FACE_SIZE, similarity, warpFace } from './align';
import { decodeDetections, letterbox, YOLO_SIZE } from './detect';
import { l2Normalize } from './math';
import { FACE_INDEX_VERSION, type Face, type FaceIndex, type RgbImage } from './types';

type OrtModule = typeof Ort;

export interface FaceEngine {
  /** Finds every face in the photo and computes its embedding. */
  index(fileId: string, img: RgbImage): Promise<FaceIndex>;
  dispose(): Promise<void>;
}

export const MODEL_FILES = {
  detector: 'yolov5s_face_640_640_static_b1.onnx',
  embedder: 'mobilefacenet_portable_static_b1.onnx',
} as const;

/** Photos are shrunk to this long edge before face work; faces are still sampled at high detail. */
export const MAX_EDGE = 2560;

export async function createEngine(
  ort: OrtModule,
  models: { detector: Uint8Array | string; embedder: Uint8Array | string },
  opts: { providers?: string[] } = {},
): Promise<FaceEngine> {
  const o = {
    executionProviders: opts.providers ?? ['wasm'],
    graphOptimizationLevel: 'all' as const,
  };
  const det = await ort.InferenceSession.create(models.detector as never, o);
  const emb = await ort.InferenceSession.create(models.embedder as never, o);

  return {
    async index(fileId, img) {
      const lb = letterbox(img);
      const input = new ort.Tensor('float32', lb.tensor, [1, 3, YOLO_SIZE, YOLO_SIZE]);
      const out = await det.run({ [det.inputNames[0]!]: input });
      const raw = out[det.outputNames[0]!]!.data as Float32Array;
      const detections = decodeDetections(raw, lb);

      const faces: Face[] = [];
      for (const d of detections) {
        const abs = d.landmarks.map((p) => ({ x: p.x * img.width, y: p.y * img.height }));
        const t = similarity(abs);
        if (!t) continue;
        const crop = warpFace(img, t);
        const e = await emb.run({
          [emb.inputNames[0]!]: new ort.Tensor('float32', faceTensor(crop), [
            1,
            FACE_SIZE,
            FACE_SIZE,
            3,
          ]),
        });
        const vec = l2Normalize(Float32Array.from(e[emb.outputNames[0]!]!.data as Float32Array));
        faces.push({
          faceID: faceId(fileId, d),
          box: d.box,
          landmarks: d.landmarks,
          score: d.score,
          blur: blurScore(crop, direction(abs)),
          embedding: vec,
        });
      }
      return { fileId, version: FACE_INDEX_VERSION, width: img.width, height: img.height, faces };
    },
    async dispose() {
      await det.release();
      await emb.release();
    },
  };
}
