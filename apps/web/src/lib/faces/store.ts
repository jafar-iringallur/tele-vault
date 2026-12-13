import { decryptBlob, encryptBlob, fromB64u, toB64u } from '@televault/shared';
import { create } from 'zustand';
import { Network } from '@capacitor/network';
import { api } from '../api/client';
import { isNativeApp } from '../env';
import { cache, type FaceRowRec } from '../cache/db';
import { useDrive, type DFile } from '../drive/store';
import { readBlob } from '../preview';
import { onLock, requireKeys } from '../session';
import { clusterFaces, type Cluster } from './cluster';
import { iou } from './math';
import { anchorsOf, suggestPairs } from './suggest';
import { FaceRunner } from './runner';
import { packIndex, packPerson, unpackIndex, unpackPerson, type Person } from './serialize';
import { FACE_INDEX_VERSION, type Box, type Face, type FaceIndex } from './types';

// ---- settings (per device) -------------------------------------------------------------------

interface Settings {
  enabled: boolean;
}
const KEY = 'tv.faces';
/** What the user explicitly chose; anything not chosen follows the defaults below. */
const readRaw = (): Partial<Settings> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
  } catch {
    return {};
  }
};
const readSettings = (): Settings => ({ enabled: readRaw().enabled === true });

// ---- types shown to the UI -------------------------------------------------------------------

export interface PersonView {
  /** Stable for this device: the person id, or the cluster id of an unnamed group. */
  key: string;
  personId: string | null;
  name: string;
  hidden: boolean;
  /** Photos (distinct files) showing this person, newest first. */
  fileIds: string[];
  faces: { faceID: string; fileId: string }[];
  cover: { fileId: string; faceID: string };
}

interface FacesState extends Settings {
  phase: 'off' | 'models' | 'scanning' | 'waiting' | 'idle' | 'error';
  /** 0-1 while the models download. */
  modelProgress: number;
  scanned: number;
  total: number;
  error: string | null;
  people: PersonView[];
  version: number;
}

export const useFaces = create<FacesState>(() => ({
  ...readSettings(),
  phase: 'off',
  modelProgress: 0,
  scanned: 0,
  total: 0,
  error: null,
  people: [],
  version: 0,
}));
const set = useFaces.setState;

// ---- in-memory state (decrypted; cleared on lock) --------------------------------------------

let indexes = new Map<string, FaceIndex>();
let persons = new Map<string, Person>();
let clusters: Cluster[] = [];
let faceById = new Map<string, Face>();
const failed = new Set<string>();
let runner: FaceRunner | null = null;
let run = 0; // bumped to cancel a running scan
let pushing: Promise<void> | null = null;

const sealRow = async (id: string, bytes: Uint8Array) =>
  toB64u(await encryptBlob(requireKeys().meta, bytes, 'face_rows', 'data_enc', id));
const openRow = async (id: string, sealed: string) =>
  decryptBlob(requireKeys().meta, fromB64u(sealed), 'face_rows', 'data_enc', id);

async function saveRow(rec: FaceRowRec) {
  await cache.putFaceRows([rec]);
}

function ingestRow(r: FaceRowRec, bytes: Uint8Array) {
  if (r.kind === 'index') {
    const ix = unpackIndex(bytes, r.id);
    if (ix.version !== FACE_INDEX_VERSION) return false;
    for (const f of indexes.get(r.id)?.faces ?? []) faceById.delete(f.faceID);
    indexes.set(r.id, ix);
    for (const f of ix.faces) faceById.set(f.faceID, f);
  } else {
    const p = unpackPerson(bytes);
    if (r.deleted) persons.delete(r.id);
    else persons.set(r.id, p);
  }
  return true;
}

async function loadLocal() {
  indexes = new Map();
  persons = new Map();
  faceById = new Map();
  const rows = await cache.faceRows();
  for (const r of rows) {
    if (r.deleted) continue;
    try {
      ingestRow(r, await openRow(r.id, r.data));
    } catch {
      // an unreadable row is skipped and rebuilt by the next scan
    }
  }
  await loadNotSame();
  const sealed = await cache.getKv<string>('fclusters');
  clusters = [];
  if (sealed) {
    try {
      clusters = JSON.parse(new TextDecoder().decode(await openRow('clusters', sealed)));
    } catch {
      clusters = [];
    }
  }
}

// ---- "are these the same person?" suggestions ---------------------------------------------------

/** Pairs the user said are different people: each side is a few of its best faces. Per device. */
let notSame: [string[], string[]][] = [];
/** How alike the pairs the user answered were, so the bar follows their answers. */
let answers: { no: number[]; yes: number[] } = { no: [], yes: [] };

async function loadNotSame() {
  notSame = [];
  const sealed = await cache.getKv<string>('fnotsame');
  if (!sealed) return;
  try {
    notSame = JSON.parse(new TextDecoder().decode(await openRow('notsame', sealed)));
  } catch {
    notSame = [];
  }
}

async function saveNotSame() {
  await cache.setKv(
    'fnotsame',
    await sealRow('notsame', new TextEncoder().encode(JSON.stringify(notSame))),
  );
}

export interface Suggestion {
  id: string;
  a: PersonView;
  b: PersonView;
  score: number;
}

/** A group's faces, leaving out any read from a small preview (those look alike too easily). */
const facesOfView = (v: PersonView): Face[] =>
  v.faces
    .filter((f) => {
      const ix = indexes.get(f.fileId);
      return !!ix && !fromPreview(ix);
    })
    .map((f) => faceById.get(f.faceID))
    .filter((f): f is Face => !!f);

/** Groups that might be the same person, for the card at the top of People. */
export function findSuggestions(people: PersonView[]): Suggestion[] {
  const shown = people.filter((p) => !p.hidden);
  const byKey = new Map(shown.map((p) => [p.key, p]));
  const pairs = suggestPairs(
    shown.map((p) => ({ key: p.key, name: p.name, faces: facesOfView(p) })),
  );
  const out: Suggestion[] = [];
  for (const pr of pairs) {
    const a = byKey.get(pr.a)!;
    const b = byKey.get(pr.b)!;
    const sa = new Set(a.faces.map((f) => f.faceID));
    const sb = new Set(b.faces.map((f) => f.faceID));
    const no = notSame.some(
      ([x, y]) =>
        (x.some((f) => sa.has(f)) && y.some((f) => sb.has(f))) ||
        (x.some((f) => sb.has(f)) && y.some((f) => sa.has(f))),
    );
    if (!no) out.push({ id: `${pr.a}|${pr.b}`, a, b, score: pr.score });
    if (out.length >= 8) break;
  }
  return out;
}

/** "No, different people": never suggest this pair again. */
export async function dismissSuggestion(s: Suggestion): Promise<void> {
  answers.no.push(s.score);
  notSame.push([anchorsOf(facesOfView(s.a)), anchorsOf(facesOfView(s.b))]);
  await saveNotSame();
  set((st) => ({ version: st.version + 1 }));
}

/** "Yes, same person": joins the two groups (the named or bigger one stays). */
export async function acceptSuggestion(s: Suggestion): Promise<string> {
  answers.yes.push(s.score);
  await saveNotSame();
  const [into, from] =
    s.a.name && !s.b.name
      ? [s.a, s.b]
      : s.b.name && !s.a.name
        ? [s.b, s.a]
        : s.a.fileIds.length >= s.b.fileIds.length
          ? [s.a, s.b]
          : [s.b, s.a];
  return mergePeople(from, into);
}

async function saveClusters() {
  await cache.setKv(
    'fclusters',
    await sealRow('clusters', new TextEncoder().encode(JSON.stringify(clusters))),
  );
}

// ---- sync ------------------------------------------------------------------------------------

async function pull() {
  let since = (await cache.getKv<number>('facesRev')) ?? 0;
  const dirty = new Set((await cache.faceRows()).filter((r) => r.dirty).map((r) => r.id));
  for (;;) {
    const page = await api.facesGet(since);
    const recs: FaceRowRec[] = [];
    for (const r of page.rows) {
      if (dirty.has(r.id)) continue; // our newer local change wins; it is uploaded next
      const rec: FaceRowRec = {
        id: r.id,
        kind: r.kind,
        data: r.dataEnc,
        deleted: r.deleted,
        dirty: 0,
      };
      recs.push(rec);
      try {
        if (r.deleted) {
          if (r.kind === 'person') persons.delete(r.id);
          else indexes.delete(r.id);
        } else ingestRow(rec, await openRow(r.id, r.dataEnc));
      } catch {
        // skip rows this build cannot read
      }
    }
    await cache.putFaceRows(recs);
    since = page.nextSince;
    await cache.setKv('facesRev', since);
    if (!page.hasMore) break;
  }
}

function push(): Promise<void> {
  pushing ??= (async () => {
    try {
      for (;;) {
        const dirty = (await cache.faceRows()).filter((r) => r.dirty);
        if (dirty.length === 0) return;
        const part: FaceRowRec[] = [];
        let bytes = 0;
        for (const r of dirty) {
          if (part.length >= 25 || (bytes > 600_000 && part.length > 0)) break;
          part.push(r);
          bytes += r.data.length;
        }
        await api.facesPut(
          part.map((r) => ({ id: r.id, kind: r.kind, dataEnc: r.data, deleted: r.deleted })),
        );
        await cache.putFaceRows(part.map((r) => ({ ...r, dirty: 0 as const })));
      }
    } finally {
      pushing = null;
    }
  })();
  return pushing;
}

// ---- people ----------------------------------------------------------------------------------

function lockedAway(folderId: string | null): boolean {
  const { folders } = useDrive.getState();
  const seen = new Set<string>();
  let cur = folderId ? folders[folderId] : undefined;
  while (cur && !seen.has(cur.id)) {
    if (cur.locked || cur.trashedAt !== null) return true;
    seen.add(cur.id);
    cur = cur.parentId ? folders[cur.parentId] : undefined;
  }
  return false;
}

/** Whether a photo's faces may show up in People right now (exists, not trashed, not locked). */
function visibleFile(id: string): DFile | null {
  const f = useDrive.getState().files[id];
  if (!f || f.trashedAt !== null || lockedAway(f.folderId)) return null;
  return f;
}

const fileOf = (faceID: string) => faceID.slice(0, faceID.indexOf('_'));
const quality = (f: Face) =>
  Math.min(f.blur, 400) * f.score * Math.sqrt(f.box.width * f.box.height);

export function rebuildPeople(): void {
  const owner = new Map<string, string>();
  for (const p of persons.values()) {
    const rej = new Set(p.rejected);
    for (const f of p.faceIDs) if (!rej.has(f) && !owner.has(f)) owner.set(f, p.id);
  }
  const groups = new Map<
    string,
    { personId: string | null; faces: { faceID: string; fileId: string }[] }
  >();
  for (const c of clusters) {
    const votes = new Map<string, number>();
    for (const f of c.faceIDs) {
      const o = owner.get(f);
      if (o) votes.set(o, (votes.get(o) ?? 0) + 1);
    }
    let pid: string | null = null;
    let best = 0;
    for (const [id, n] of votes)
      if (n > best || (n === best && persons.get(id)!.name && !persons.get(pid ?? '')?.name)) {
        pid = id;
        best = n;
      }
    const key = pid ?? c.id;
    const g = groups.get(key) ?? { personId: pid, faces: [] };
    for (const faceID of c.faceIDs) {
      const rej = pid && persons.get(pid)!.rejected.includes(faceID);
      const fileId = fileOf(faceID);
      if (!rej && visibleFile(fileId)) g.faces.push({ faceID, fileId });
    }
    groups.set(key, g);
  }
  const files = useDrive.getState().files;
  const people: PersonView[] = [];
  for (const [key, g] of groups) {
    const person = g.personId ? persons.get(g.personId)! : null;
    const fileIds = [...new Set(g.faces.map((f) => f.fileId))].sort(
      (a, b) => (files[b]?.sortTime ?? 0) - (files[a]?.sortTime ?? 0),
    );
    // Unnamed groups appear once they have 2+ photos; named people always.
    if (fileIds.length === 0 || (!person?.name && fileIds.length < 2)) continue;
    let cover = person?.cover ? g.faces.find((f) => f.faceID === person.cover) : undefined;
    if (!cover) {
      // The best face among the person's most recent photos, so the cover looks like them now.
      let bestQ = -1;
      const recent = new Set(fileIds.slice(0, 12));
      for (const f of g.faces) {
        if (!recent.has(f.fileId)) continue;
        const face = faceById.get(f.faceID);
        const q = face ? quality(face) : 0;
        if (q > bestQ) {
          bestQ = q;
          cover = f;
        }
      }
    }
    people.push({
      key,
      personId: person?.id ?? null,
      name: person?.name ?? '',
      hidden: person?.hidden ?? false,
      fileIds,
      faces: g.faces,
      cover: cover!,
    });
  }
  people.sort((a, b) => Number(!!b.name) - Number(!!a.name) || b.fileIds.length - a.fileIds.length);
  set((s) => ({ people, version: s.version + 1 }));
}

/** The face data for drawing a face crop. */
export const faceOf = (faceID: string): { face: Face; width: number; height: number } | null => {
  const f = faceById.get(faceID);
  const ix = indexes.get(fileOf(faceID));
  return f && ix ? { face: f, width: ix.width, height: ix.height } : null;
};

/** One face found in a photo, as the viewer draws it. */
export interface FileFace {
  faceID: string;
  box: Box;
  /** The person (or unnamed group) the face belongs to; null when it is not in any group. */
  key: string | null;
  name: string;
  /** Whether the face is in a group at all (very small or blurry faces are not). */
  grouped: boolean;
}

let lookup: { version: number; byFace: Map<string, PersonView>; grouped: Set<string> } | null =
  null;
function lookups() {
  const version = useFaces.getState().version;
  if (lookup?.version !== version) {
    const byFace = new Map<string, PersonView>();
    for (const p of useFaces.getState().people) for (const f of p.faces) byFace.set(f.faceID, p);
    lookup = { version, byFace, grouped: new Set(clusters.flatMap((c) => c.faceIDs)) };
  }
  return lookup;
}

/** The faces found in a photo, or null when the photo has not been scanned yet. */
export function facesOfFile(fileId: string): FileFace[] | null {
  const ix = indexes.get(fileId);
  if (!ix) return null;
  const { byFace, grouped } = lookups();
  return ix.faces.map((f) => {
    const p = byFace.get(f.faceID);
    return {
      faceID: f.faceID,
      box: f.box,
      key: p?.key ?? null,
      name: p?.name ?? '',
      grouped: grouped.has(f.faceID),
    };
  });
}

/** The group a face is in (for its photos), or null. */
export const personOfFace = (faceID: string): PersonView | null =>
  lookups().byFace.get(faceID) ?? null;

/** Gives the person behind this face a name, creating the person when the face has none yet. */
export async function nameFace(faceID: string, name: string): Promise<void> {
  const v = personOfFace(faceID);
  if (v) await renamePerson(v, name);
  else
    await savePerson({
      id: crypto.randomUUID(),
      name: name.trim(),
      faceIDs: [faceID],
      rejected: [],
      hidden: false,
      cover: null,
    });
}

async function savePerson(p: Person | null, id = p!.id, deleted = false): Promise<string> {
  if (p && !deleted) persons.set(id, p);
  else persons.delete(id);
  const bytes = packPerson(
    p ?? { id, name: '', faceIDs: [], rejected: [], hidden: false, cover: null },
  );
  await saveRow({ id, kind: 'person', data: await sealRow(id, bytes), deleted, dirty: 1 });
  rebuildPeople();
  void push().catch(() => undefined);
  return id;
}

const personFor = (v: PersonView): Person =>
  (v.personId && persons.get(v.personId)) || {
    id: crypto.randomUUID(),
    name: '',
    faceIDs: v.faces.map((f) => f.faceID),
    rejected: [],
    hidden: false,
    cover: null,
  };

export const renamePerson = (v: PersonView, name: string) =>
  savePerson({ ...personFor(v), name: name.trim() });
export const hidePerson = (v: PersonView, hidden: boolean) =>
  savePerson({ ...personFor(v), hidden });
export const setCover = (v: PersonView, faceID: string) =>
  savePerson({ ...personFor(v), cover: faceID });

/** "These are the same person": everything in `from` joins `into`. */
export async function mergePeople(from: PersonView, into: PersonView): Promise<string> {
  const target = personFor(into);
  const ids = new Set([...target.faceIDs, ...from.faces.map((f) => f.faceID)]);
  const rej = new Set(target.rejected);
  for (const f of from.faces) rej.delete(f.faceID);
  if (from.personId) {
    const p = persons.get(from.personId);
    if (p && !target.name) target.name = p.name;
    await savePerson(null, from.personId, true);
  }
  return savePerson({ ...target, faceIDs: [...ids], rejected: [...rej] });
}

/** "This is not them": takes one face out of the person. */
export async function removeFace(v: PersonView, faceID: string): Promise<void> {
  const p = personFor(v);
  await savePerson({
    ...p,
    faceIDs: p.faceIDs.filter((f) => f !== faceID),
    rejected: [...new Set([...p.rejected, faceID])],
  });
}

// ---- scanning --------------------------------------------------------------------------------

/** Downloading originals is for Wi-Fi: on mobile data the scan waits instead of using it up. */
export async function onUnmeteredNetwork(): Promise<boolean> {
  if (!isNativeApp) {
    const c = (navigator as Navigator & { connection?: { type?: string; saveData?: boolean } })
      .connection;
    return !(c?.type === 'cellular' || c?.saveData);
  }
  try {
    return (await Network.getStatus()).connectionType === 'wifi';
  } catch {
    return false;
  }
}

/** Faces are only ever read from the full-size photo: a 480 px preview is too coarse to tell people apart. */
const MAX_ORIGINAL = 40_000_000;

/** Results from the old preview-based scan (small photo, no `full` mark) are scanned again. */
const fromPreview = (ix: FaceIndex) => !ix.full && Math.max(ix.width, ix.height) <= 512;

function todo(): DFile[] {
  const out: DFile[] = [];
  for (const f of Object.values(useDrive.getState().files)) {
    if (f.kind !== 'image' || failed.has(f.id) || !visibleFile(f.id)) continue;
    const ix = indexes.get(f.id);
    if (!ix || fromPreview(ix)) out.push(f);
  }
  // Photos with no result yet first, then the old preview-based ones; newest first within each.
  return out.sort(
    (a, b) => Number(indexes.has(a.id)) - Number(indexes.has(b.id)) || b.sortTime - a.sortTime,
  );
}

/**
 * Stores a photo's new result. If it replaces an older one, the old faces leave the groups and
 * any person that pointed at them is moved to the matching new face, so names survive a rescan.
 */
async function install(ix: FaceIndex): Promise<void> {
  const old = indexes.get(ix.fileId);
  if (old) {
    const moved = new Map<string, string>();
    for (const o of old.faces) {
      faceById.delete(o.faceID);
      let best = 0.3;
      for (const n of ix.faces) {
        const v = iou(o.box, n.box);
        if (v > best) {
          best = v;
          moved.set(o.faceID, n.faceID);
        }
      }
    }
    const map = (ids: string[]) => [
      ...new Set(
        ids.flatMap((f) => (fileOf(f) !== ix.fileId ? [f] : moved.has(f) ? [moved.get(f)!] : [])),
      ),
    ];
    for (const p of [...persons.values()]) {
      const mentions = (ids: string[]) => ids.some((f) => fileOf(f) === ix.fileId);
      if (
        !mentions(p.faceIDs) &&
        !mentions(p.rejected) &&
        !(p.cover && fileOf(p.cover) === ix.fileId)
      )
        continue;
      const np: Person = {
        ...p,
        faceIDs: map(p.faceIDs),
        rejected: map(p.rejected),
        cover: p.cover && fileOf(p.cover) === ix.fileId ? (moved.get(p.cover) ?? null) : p.cover,
      };
      persons.set(p.id, np);
      await saveRow({
        id: p.id,
        kind: 'person',
        data: await sealRow(p.id, packPerson(np)),
        deleted: false,
        dirty: 1,
      });
    }
  }
  indexes.set(ix.fileId, ix);
  for (const f of ix.faces) faceById.set(f.faceID, f);
  await saveRow({
    id: ix.fileId,
    kind: 'index',
    data: await sealRow(ix.fileId, packIndex(ix)),
    deleted: false,
    dirty: 1,
  });
}

/** Puts every face that is not in a group yet into one (this device's own groups). */
async function clusterPass() {
  const time = (id: string) => useDrive.getState().files[id]?.sortTime ?? 0;
  // Faces that no longer exist (a photo was scanned again) leave their groups.
  clusters = clusters
    .map((c) => ({ ...c, faceIDs: c.faceIDs.filter((f) => faceById.has(f)) }))
    .filter((c) => c.faceIDs.length > 0);
  const res = await clusterFaces([...indexes.values()], clusters, time);
  clusters = res.clusters;
  await saveClusters();
  rebuildPeople();
}

async function scanLoop(my: number) {
  const alive = () => run === my && useFaces.getState().enabled;
  const queue = todo();
  const done = [...indexes.values()].filter((ix) => !fromPreview(ix)).length;
  set({ total: done + queue.length, scanned: done });
  if (queue.length === 0) return set({ phase: 'idle' });
  runner ??= new FaceRunner();
  set({ phase: 'models', modelProgress: 0 });
  await runner.start((f) => alive() && set({ modelProgress: f }));
  if (!alive()) return;
  let pending = 0;
  const flush = async () => {
    if (pending === 0) return;
    pending = 0;
    await clusterPass();
  };
  let n = 0;
  for (const file of queue) {
    if (!alive()) return;
    if (file.sizePlain > MAX_ORIGINAL) {
      failed.add(file.id);
      continue;
    }
    if (n++ % 10 === 0 && !(await onUnmeteredNetwork())) {
      await flush();
      return set({ phase: 'waiting' }); // tried again by the next 5-minute check
    }
    if (useFaces.getState().phase !== 'scanning') set({ phase: 'scanning' });
    let blob: Blob;
    try {
      blob = await readBlob(file);
    } catch {
      // Could not download it (offline, interrupted): leave it for the next round, not forever.
      await flush();
      return set({ phase: 'waiting' });
    }
    if (!alive()) return;
    try {
      const ix = { ...(await runner.index(file.id, blob)), full: true };
      if (!alive()) return;
      await install(ix);
      pending++;
      set((s) => ({ scanned: s.scanned + 1 }));
      if (pending >= 20) {
        await flush();
        void push().catch(() => undefined);
      }
    } catch {
      failed.add(file.id); // undecodable image; retried after a restart
    }
  }
  await flush();
  await push().catch(() => undefined);
  if (alive()) set({ phase: 'idle' });
}

export interface RescanResult {
  photos: number;
  skipped: number;
  /** Faces that, once scanned again, matched another person and moved there. */
  moved: number;
  /** The key of the person the rescanned faces mostly belong to now. */
  key: string | null;
}

/**
 * Scans every photo of one person again, from the full-size original, and regroups the faces:
 * faces that now match somebody else join that person.
 */
export async function rescanPerson(
  v: PersonView,
  onProgress: (done: number, total: number) => void,
  stop: { current: boolean },
): Promise<RescanResult> {
  const files = v.fileIds
    .map((id) => visibleFile(id))
    .filter((f): f is DFile => !!f && f.kind === 'image');
  runner ??= new FaceRunner();
  await runner.start();
  const mine = new Set<string>();
  let skipped = 0;
  onProgress(0, files.length);
  for (let i = 0; i < files.length && !stop.current; i++) {
    const file = files[i]!;
    try {
      if (file.sizePlain > MAX_ORIGINAL) throw new Error('too large');
      const ix = { ...(await runner.index(file.id, await readBlob(file))), full: true };
      await install(ix);
      for (const f of ix.faces) mine.add(f.faceID);
    } catch {
      skipped++;
    }
    onProgress(i + 1, files.length);
  }
  await clusterPass();
  void push().catch(() => undefined);
  const tally = new Map<string, number>();
  for (const p of useFaces.getState().people)
    for (const f of p.faces) if (mine.has(f.faceID)) tally.set(p.key, (tally.get(p.key) ?? 0) + 1);
  let key: string | null = v.personId && tally.has(v.personId) ? v.personId : null;
  if (!key) for (const [k, n] of tally) if (n > (tally.get(key ?? '') ?? 0)) key = k;
  const total = [...tally.values()].reduce((a, b) => a + b, 0);
  return {
    photos: files.length - skipped,
    skipped,
    moved: total - (key ? (tally.get(key) ?? 0) : 0),
    key,
  };
}

/** Finds the faces in one photo (or again), from the full-size original. Returns how many. */
export async function scanFile(fileId: string): Promise<number> {
  const file = visibleFile(fileId);
  if (!useFaces.getState().enabled || !loaded)
    throw new Error('Turn on People first, in the People tab.');
  if (!file || file.kind !== 'image') throw new Error('Only photos can be scanned.');
  if (file.sizePlain > MAX_ORIGINAL) throw new Error('This photo is too large to scan.');
  runner ??= new FaceRunner();
  await runner.start();
  const ix = { ...(await runner.index(file.id, await readBlob(file))), full: true };
  await install(ix);
  await clusterPass();
  void push().catch(() => undefined);
  return ix.faces.length;
}

let loaded = false;

/**
 * A photo was just uploaded: scan the original file now, while it is still on the device. No
 * download, and the best quality. Anything that cannot be done here is left to the regular scan.
 */
export async function scanUploaded(fileId: string, file: Blob): Promise<void> {
  if (
    !useFaces.getState().enabled ||
    !loaded ||
    indexes.has(fileId) ||
    !file.type.startsWith('image/')
  )
    return;
  if (file.size > 40_000_000) return;
  try {
    runner ??= new FaceRunner();
    await runner.start();
    const ix = { ...(await runner.index(fileId, file)), full: true };
    if (indexes.has(fileId) || !useFaces.getState().enabled) return;
    await install(ix);
    await clusterPass();
    void push().catch(() => undefined);
  } catch {
    // unsupported format (for example HEIC) or models not ready: the regular scan handles it
  }
}

let starting = false;
/** Loads saved faces, syncs, then scans any photos that have not been scanned yet. */
export async function startFaces(): Promise<void> {
  if (!useFaces.getState().enabled || starting) return;
  starting = true;
  const my = ++run;
  try {
    set({ error: null, phase: 'scanning' });
    if (!loaded) {
      await loadLocal();
      loaded = true;
    }
    rebuildPeople();
    await pull().catch(() => undefined);
    await clusterPass();
    await scanLoop(my);
  } catch (e) {
    set({ phase: 'error', error: e instanceof Error ? e.message : 'Face scan failed.' });
  } finally {
    starting = false;
  }
}

export function setFacesEnabled(enabled: boolean): void {
  localStorage.setItem(KEY, JSON.stringify({ ...readRaw(), enabled }));
  set({ enabled });
  if (enabled) void startFaces();
  else {
    run++;
    runner?.stop();
    runner = null;
    set({ phase: 'off' });
  }
}

/** Deletes every face result, here and on the server. The photos themselves are untouched. */
export async function resetFaces(): Promise<void> {
  run++;
  runner?.stop();
  runner = null;
  await api.facesDeleteAll();
  await cache.clearFaces();
  indexes = new Map();
  persons = new Map();
  faceById = new Map();
  clusters = [];
  notSame = [];
  answers = { no: [], yes: [] };
  failed.clear();
  loaded = true;
  set({ people: [], scanned: 0, total: 0, phase: 'off' });
  if (useFaces.getState().enabled) void startFaces();
}

onLock(() => {
  run++;
  runner?.stop();
  runner = null;
  indexes = new Map();
  persons = new Map();
  faceById = new Map();
  clusters = [];
  notSame = [];
  answers = { no: [], yes: [] };
  failed.clear();
  loaded = false;
  set({ people: [], phase: useFaces.getState().enabled ? 'idle' : 'off', scanned: 0, total: 0 });
});
