// Derived from Ente Photos (AGPL-3.0): github.com/ente-io/ente, see NOTICE.

export interface Point {
  x: number;
  y: number;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One face in one photo. Coordinates are fractions (0 to 1) of the photo's width and height. */
export interface Face {
  /** `${fileId}_${box digits}`: stable if the same photo is indexed again. */
  faceID: string;
  box: Box;
  /** Left eye, right eye, nose, left mouth corner, right mouth corner. */
  landmarks: Point[];
  score: number;
  blur: number;
  /** L2-normalised, so a dot product of two embeddings is their cosine similarity. */
  embedding: Float32Array;
}

export interface FaceIndex {
  fileId: string;
  version: number;
  width: number;
  height: number;
  /** Scanned from the full-size photo (older rows lack this and are told apart by their size). */
  full?: boolean;
  faces: Face[];
}

/** Bump when the models or pre/post-processing change in a way that makes old vectors unusable. */
export const FACE_INDEX_VERSION = 1;

/** A decoded photo: tightly packed RGB bytes. */
export interface RgbImage {
  width: number;
  height: number;
  data: Uint8Array;
}
