/** HEIC/HEIF photos (the iPhone default) that this browser cannot show itself. */

export const isHeic = (mime: string, name = ''): boolean =>
  /^image\/hei[cf]/i.test(mime) || /\.(heic|heif)$/i.test(name);

interface HeifImage {
  get_width(): number;
  get_height(): number;
  display(
    target: { data: Uint8ClampedArray; width: number; height: number },
    cb: (out: unknown) => void,
  ): void;
}
interface Heif {
  HeifDecoder: new () => { decode(data: Uint8Array): HeifImage[] };
}

let lib: Promise<Heif> | undefined;
/** The decoder (about 1.5 MB of WebAssembly) is fetched the first time a HEIC photo needs it. */
const load = () =>
  (lib ??= import('libheif-js/wasm-bundle').then(
    (m) => ((m as { default?: Heif }).default ?? m) as unknown as Heif,
  ));

/** Decodes a HEIC photo and re-encodes it as a JPEG, in the browser. */
export async function heicToJpeg(blob: Blob, quality = 0.9): Promise<Blob> {
  const heif = await load();
  const images = new heif.HeifDecoder().decode(new Uint8Array(await blob.arrayBuffer()));
  const img = images[0];
  if (!img) throw new Error('Could not read this HEIC photo.');
  const w = img.get_width();
  const h = img.get_height();
  const pixels = new Uint8ClampedArray(w * h * 4);
  await new Promise<void>((resolve, reject) =>
    img.display({ data: pixels, width: w, height: h }, (out) =>
      out ? resolve() : reject(new Error('Could not decode this HEIC photo.')),
    ),
  );
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.putImageData(new ImageData(pixels, w, h), 0, 0);
  const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', quality));
  if (!out) throw new Error('Could not convert this HEIC photo.');
  return out;
}

/** True when the browser can draw this image itself. */
export async function canDecodeNatively(blob: Blob): Promise<boolean> {
  try {
    (await createImageBitmap(blob)).close();
    return true;
  } catch {
    return false;
  }
}

/** A blob the browser can show: HEIC is converted, everything else is returned as is. */
export async function displayable(blob: Blob, mime: string, name = ''): Promise<Blob> {
  if (!isHeic(mime, name) || (await canDecodeNatively(blob))) return blob;
  return heicToJpeg(blob);
}
