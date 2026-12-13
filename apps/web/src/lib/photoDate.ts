/** When a photo or video was taken, from its file name or the date stored inside the file. */

const valid = (y: number, mo: number, d: number, h = 12, mi = 0, s = 0): number | null => {
  if (y < 1990 || y > new Date().getFullYear() + 1) return null;
  const t = new Date(y, mo - 1, d, h, mi, s);
  if (t.getFullYear() !== y || t.getMonth() !== mo - 1 || t.getDate() !== d) return null;
  if (h > 23 || mi > 59 || s > 59) return null;
  return t.getTime() > Date.now() + 86_400_000 ? null : t.getTime();
};

export interface NameDate {
  time: number;
  /** False when the name only has a day (WhatsApp style); the time of day is a guess. */
  hasTime: boolean;
}

/**
 * Reads a date out of names such as 20250927_125022.jpg, IMG_20250927_125022.jpg,
 * PXL_20250927_125022123.jpg, IMG20240410105730.jpg, Screenshot_2025-09-27-12-50-22.png or IMG-20250919-WA0019.jpg.
 * Names like IMG_2063.jpg carry no date and give null.
 */
export function dateFromName(name: string): NameDate | null {
  const n = name.replace(/\.[^.]+$/, '');
  let m =
    /(?<!\d)((?:19|20)\d{2})[-_.]?(\d{2})[-_.]?(\d{2})[-_ T.]*(\d{2})[-_.:]?(\d{2})[-_.:]?(\d{2})/.exec(
      n,
    );
  if (m) {
    const t = valid(+m[1]!, +m[2]!, +m[3]!, +m[4]!, +m[5]!, +m[6]!);
    if (t !== null) return { time: t, hasTime: true };
  }
  m = /(?<!\d)((?:19|20)\d{2})(\d{2})(\d{2})(?!\d)/.exec(n);
  if (m) {
    const t = valid(+m[1]!, +m[2]!, +m[3]!);
    if (t !== null) return { time: t, hasTime: false };
  }
  return null;
}

/** The "date taken" stored inside a JPEG (EXIF), as local time, or null. Reads only the header. */
export async function exifDate(file: Blob): Promise<number | null> {
  const buf = await file.slice(0, 262_144).arrayBuffer();
  const v = new DataView(buf);
  if (v.byteLength < 12 || v.getUint16(0) !== 0xffd8) return null;
  let p = 2;
  while (p + 4 <= v.byteLength) {
    if (v.getUint8(p) !== 0xff) return null;
    const marker = v.getUint8(p + 1);
    const len = v.getUint16(p + 2);
    if (marker === 0xe1 && v.getUint32(p + 4) === 0x45786966) return readExif(v, p + 10);
    if (marker === 0xda) return null;
    p += 2 + len;
  }
  return null;
}

function readExif(v: DataView, tiff: number): number | null {
  const le = v.getUint16(tiff) === 0x4949;
  const u16 = (o: number) => v.getUint16(o, le);
  const u32 = (o: number) => v.getUint32(o, le);
  const ascii = (o: number, n: number) => {
    let s = '';
    for (let i = 0; i < n && o + i < v.byteLength; i++) {
      const c = v.getUint8(o + i);
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s;
  };
  const find = (ifd: number, tag: number): { type: number; count: number; at: number } | null => {
    if (ifd + 2 > v.byteLength) return null;
    const n = u16(ifd);
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      if (e + 12 > v.byteLength) return null;
      if (u16(e) === tag) return { type: u16(e + 2), count: u32(e + 4), at: e + 8 };
    }
    return null;
  };
  const text = (e: { count: number; at: number }) => ascii(tiff + u32(e.at), e.count);
  try {
    const ifd0 = tiff + u32(tiff + 4);
    const sub = find(ifd0, 0x8769);
    const exif = sub ? tiff + u32(sub.at) : -1;
    const e = (exif >= 0 && (find(exif, 0x9003) ?? find(exif, 0x9004))) || find(ifd0, 0x0132);
    if (!e) return null;
    const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(text(e));
    return m ? valid(+m[1]!, +m[2]!, +m[3]!, +m[4]!, +m[5]!, +m[6]!) : null;
  } catch {
    return null;
  }
}

/** Best guess for when a file about to be uploaded was taken. */
export async function takenAt(file: File): Promise<number> {
  const jpeg = /jpe?g$/i.test(file.name) || file.type === 'image/jpeg';
  if (jpeg) {
    const t = await exifDate(file).catch(() => null);
    if (t) return t;
  }
  const n = dateFromName(file.name);
  if (n) {
    // A day-only name keeps the file's own time of day when it is the same day.
    if (
      !n.hasTime &&
      file.lastModified &&
      new Date(file.lastModified).toDateString() === new Date(n.time).toDateString()
    )
      return file.lastModified;
    return n.time;
  }
  return file.lastModified || Date.now();
}
