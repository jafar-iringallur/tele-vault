// Development-only sample data so every screen can be looked at without a vault.
// Enabled by `localStorage['tv-demo'] = '1'` in dev builds; never reachable in production.
import { useDrive, type DFile, type DFolder } from './drive/store';

const art = (i: number): string => {
  const h = (i * 47) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${h} 80% 62%)"/><stop offset="1" stop-color="hsl(${(h + 50) % 360} 70% 38%)"/></linearGradient></defs><rect width="600" height="600" fill="url(#g)"/><circle cx="${120 + ((i * 83) % 360)}" cy="170" r="58" fill="#fff" opacity=".75"/><path d="M0 600V420l140-120 120 100 140-150 200 170v180z" fill="hsl(${h} 40% 18%)" opacity=".8"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

let seeded = false;
export function seedDemo() {
  if (seeded) return;
  seeded = true;
  const now = Date.now();
  const day = 86_400_000;
  const folder = (id: string, name: string, parentId: string | null = null): DFolder => ({
    id,
    parentId,
    name,
    locked: false,
    trashedAt: null,
    createdAt: now,
    updatedAt: now,
    rev: 1,
  });
  const file = (
    n: number,
    name: string,
    kind: string,
    mime: string,
    folderId: string | null,
    ageDays: number,
    size: number,
  ): DFile => ({
    id: `demo-file-${n}`,
    folderId,
    name,
    mime,
    kind,
    sizePlain: size,
    sizeEnc: size + 64,
    chunkCount: 1,
    fkWrapped: '',
    dedupMac: null,
    tgParts: [],
    favorite: false,
    sortTime: now - ageDays * day - n * 3_600_000,
    trashedAt: null,
    createdAt: now,
    updatedAt: now,
    rev: 1,
    demoUrl: kind === 'image' ? art(n) : undefined,
  });
  const folders = [
    folder('demo-f1', 'Family'),
    folder('demo-f2', 'Trips 2026'),
    folder('demo-f3', 'Receipts'),
  ];
  const files: DFile[] = [
    ...Array.from({ length: 11 }, (_, i) =>
      file(
        i,
        `IMG_${4200 + i}.jpg`,
        'image',
        'image/jpeg',
        i < 3 ? 'demo-f1' : i < 5 ? 'demo-f2' : null,
        i < 4 ? 0 : i < 7 ? 1 : 9 + i,
        2_400_000 + i * 90_000,
      ),
    ),
    ...Array.from({ length: 12 }, (_, i) =>
      file(
        30 + i,
        `IMG_${4300 + i}.jpg`,
        'image',
        'image/jpeg',
        null,
        i < 6 ? 0 : 1,
        2_000_000 + i * 70_000,
      ),
    ),
    file(20, 'Passport scan.pdf', 'pdf', 'application/pdf', null, 3, 1_820_000),
    file(21, 'Trip notes.txt', 'text', 'text/plain', null, 3, 4_300),
    file(22, 'Birthday.mp4', 'video', 'video/mp4', null, 12, 48_000_000),
    file(23, 'Archive.zip', 'other', 'application/zip', null, 20, 9_300_000),
  ];
  useDrive.setState({
    folders: Object.fromEntries(folders.map((f) => [f.id, f])),
    files: Object.fromEntries(files.map((f) => [f.id, f])),
    loaded: true,
  });
}
