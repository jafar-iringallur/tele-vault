import { cache } from '../cache/db';
import { useDrive } from '../drive/store';
import { readBlob } from '../preview';
import { requireKeys } from '../session';
import { openThumb, sealThumb } from '../thumbs';
import { faceOf, onUnmeteredNetwork } from './store';

/**
 * A sharp, small picture of one face for the People list. The grid thumbnail (480 px) is too
 * coarse to cut a face from, so the crop is made once from the full-size photo, sealed like a
 * thumbnail and kept on this device. It needs a download, so it waits for Wi-Fi.
 */
const SIZE = 192;
const urls = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();
let chain: Promise<unknown> = Promise.resolve();

const key = (faceID: string) => `face:${faceID}`;

async function build(faceID: string): Promise<string | null> {
  const { meta } = requireKeys();
  const sealed = (await cache.getThumbs([key(faceID)]))[key(faceID)];
  if (sealed) return URL.createObjectURL(await openThumb(meta, sealed, key(faceID)));

  const info = faceOf(faceID);
  const file = useDrive.getState().files[faceID.slice(0, faceID.indexOf('_'))];
  if (!info || !file || !(await onUnmeteredNetwork())) return null;
  const bmp = await createImageBitmap(await readBlob(file), { imageOrientation: 'from-image' });
  try {
    const { face } = info;
    const side = Math.max(face.box.width * bmp.width, face.box.height * bmp.height) * 1.7;
    const cx = (face.box.x + face.box.width / 2) * bmp.width;
    const cy = (face.box.y + face.box.height / 2) * bmp.height;
    const canvas = new OffscreenCanvas(SIZE, SIZE);
    const g = canvas.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, cx - side / 2, cy - side / 2, side, side, 0, 0, SIZE, SIZE);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
    await cache.putThumbs({ [key(faceID)]: await sealThumb(meta, blob, key(faceID)) });
    return URL.createObjectURL(blob);
  } finally {
    bmp.close();
  }
}

/** The sharp crop of a face, or null while it cannot be made (no Wi-Fi, photo unreadable). */
export function sharpCrop(faceID: string): Promise<string | null> {
  const have = urls.get(faceID);
  if (have) return Promise.resolve(have);
  let p = pending.get(faceID);
  if (!p) {
    // One at a time: each needs a full-size download and decode.
    p = chain
      .then(() => build(faceID))
      .then(
        (u) => {
          if (u) urls.set(faceID, u);
          return u;
        },
        () => null,
      )
      .finally(() => pending.delete(faceID));
    chain = p;
    pending.set(faceID, p);
  }
  return p;
}
