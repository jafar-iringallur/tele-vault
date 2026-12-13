import { describe, expect, it } from 'vitest';
import { dateFromName, exifDate } from './photoDate';

const ymdhms = (t: number) => {
  const d = new Date(t);
  return [
    d.getFullYear(),
    d.getMonth() + 1,
    d.getDate(),
    d.getHours(),
    d.getMinutes(),
    d.getSeconds(),
  ];
};

describe('dateFromName', () => {
  it('reads the common camera and app formats', () => {
    expect(ymdhms(dateFromName('20250927_125022.jpg')!.time)).toEqual([2025, 9, 27, 12, 50, 22]);
    expect(ymdhms(dateFromName('IMG_20250927_125022.jpg')!.time)).toEqual([
      2025, 9, 27, 12, 50, 22,
    ]);
    expect(ymdhms(dateFromName('PXL_20250927_125022123.jpg')!.time)).toEqual([
      2025, 9, 27, 12, 50, 22,
    ]);
    expect(ymdhms(dateFromName('IMG20240410105730.jpg')!.time)).toEqual([2024, 4, 10, 10, 57, 30]);
    expect(ymdhms(dateFromName('Screenshot_2025-09-27-12-50-22.png')!.time)).toEqual([
      2025, 9, 27, 12, 50, 22,
    ]);
  });
  it('reads a day-only WhatsApp name', () => {
    const n = dateFromName('IMG-20250919-WA00019.jpg')!;
    expect(n.hasTime).toBe(false);
    expect(ymdhms(n.time).slice(0, 3)).toEqual([2025, 9, 19]);
  });
  it('gives nothing for names without a date', () => {
    expect(dateFromName('IMG_2063.jpg')).toBeNull();
    expect(dateFromName('photo 12345678.jpg')).toBeNull();
    expect(dateFromName('20251399_000000.jpg')).toBeNull();
    expect(dateFromName('12345678901234.jpg')).toBeNull();
  });
});

describe('exifDate', () => {
  it('reads DateTimeOriginal from a JPEG header', async () => {
    const text = '2024:03:05 14:07:09\0';
    const exif = new Uint8Array(200);
    const v = new DataView(exif.buffer);
    // "Exif\0\0" then a little-endian TIFF block starting at offset 6
    exif.set([0x45, 0x78, 0x69, 0x66, 0, 0, 0x49, 0x49]);
    v.setUint16(8, 42, true);
    v.setUint32(10, 8, true); // IFD0 at TIFF+8
    const t = 6;
    v.setUint16(t + 8, 1, true); // one entry: ExifIFD pointer
    v.setUint16(t + 10, 0x8769, true);
    v.setUint16(t + 12, 4, true);
    v.setUint32(t + 14, 1, true);
    v.setUint32(t + 18, 30, true); // Exif IFD at TIFF+30
    v.setUint16(t + 30, 1, true);
    v.setUint16(t + 32, 0x9003, true);
    v.setUint16(t + 34, 2, true);
    v.setUint32(t + 36, text.length, true);
    v.setUint32(t + 40, 60, true); // string at TIFF+60
    for (let i = 0; i < text.length; i++) exif[t + 60 + i] = text.charCodeAt(i);
    const seg = new Uint8Array(4 + exif.length);
    seg.set([0xff, 0xe1, 0, 0]);
    new DataView(seg.buffer).setUint16(2, exif.length + 2);
    seg.set(exif, 4);
    const jpg = new Blob([new Uint8Array([0xff, 0xd8]), seg, new Uint8Array([0xff, 0xda, 0, 2])]);
    expect(ymdhms((await exifDate(jpg))!)).toEqual([2024, 3, 5, 14, 7, 9]);
  });
});
