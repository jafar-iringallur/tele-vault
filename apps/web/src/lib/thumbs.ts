import { heicToJpeg, isHeic } from './heic';
import { MAX_THUMB_BYTES, decryptBlob, encryptBlob, fromB64u, toB64u } from '@televault/shared';

/** Longest edge of a grid thumbnail. Small enough to fit the 64 KB budget, sharp on 3x phones. */
const EDGE = 480;

type Drawable = ImageBitmap | HTMLVideoElement;

async function encodeCanvas(src: Drawable, w: number, h: number): Promise<Blob | null> {
  const scale = Math.min(1, EDGE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  canvas.getContext('2d')!.drawImage(src, 0, 0, canvas.width, canvas.height);
  const toBlob = (type: string, q: number) =>
    new Promise<Blob | null>((r) => canvas.toBlob(r, type, q));
  // Safari cannot encode WebP and silently returns PNG, so check what we got.
  for (const q of [0.8, 0.65, 0.5]) {
    let out = await toBlob('image/webp', q);
    if (out?.type !== 'image/webp') out = await toBlob('image/jpeg', q);
    if (out && out.size <= MAX_THUMB_BYTES - 64) return out;
  }
  return null;
}

/** Downscaled thumbnail of an image file, or null when the browser cannot decode it. */
export async function imageThumb(blob: Blob, name = ''): Promise<Blob | null> {
  try {
    let bmp: ImageBitmap;
    try {
      bmp = await createImageBitmap(blob);
    } catch (e) {
      // HEIC (iPhone photos) is not decodable in most browsers: convert it first.
      if (!isHeic(blob.type, name)) throw e;
      bmp = await createImageBitmap(await heicToJpeg(blob, 0.85));
    }
    try {
      return await encodeCanvas(bmp, bmp.width, bmp.height);
    } finally {
      bmp.close();
    }
  } catch {
    return null;
  }
}

/** A frame from the first seconds of a video, using the browser's own decoder. */
export async function videoThumb(file: Blob): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'metadata';
  video.playsInline = true;
  try {
    return await new Promise<Blob | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 10_000);
      const done = (v: Blob | null) => {
        clearTimeout(timer);
        resolve(v);
      };
      video.onerror = () => done(null);
      video.onloadedmetadata = () => {
        video.currentTime = Math.min(1, (video.duration || 2) * 0.1);
      };
      video.onseeked = () => {
        if (!video.videoWidth) return done(null);
        void encodeCanvas(video, video.videoWidth, video.videoHeight).then(done, () => done(null));
      };
      video.src = url;
    });
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** Thumbnail for a file just being uploaded (image or video), or null. */
export async function makeThumb(file: File, kind: string): Promise<Blob | null> {
  // Files read lazily (Android camera backup) offer asBlob() for the small ones.
  const lazy = (file as File & { asBlob?: () => Promise<Blob | null> }).asBlob;
  const src = lazy ? await lazy.call(file) : file;
  if (!src) return null;
  return kind === 'image' ? imageThumb(src, file.name) : kind === 'video' ? videoThumb(src) : null;
}

// ---- encryption: the thumbnail is bound to its file id, like every other field --------------

export async function sealThumb(metaKey: CryptoKey, thumb: Blob, fileId: string): Promise<string> {
  const bytes = new Uint8Array(await thumb.arrayBuffer());
  return toB64u(await encryptBlob(metaKey, bytes, 'thumbs', 'data_enc', fileId));
}

export async function openThumb(metaKey: CryptoKey, sealed: string, fileId: string): Promise<Blob> {
  const bytes = await decryptBlob(metaKey, fromB64u(sealed), 'thumbs', 'data_enc', fileId);
  // Sniff the type: WebP starts with "RIFF", otherwise it is JPEG.
  const isWebp = bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46;
  return new Blob([bytes as BlobPart], { type: isWebp ? 'image/webp' : 'image/jpeg' });
}
