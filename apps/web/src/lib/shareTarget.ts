import { registerPlugin } from '@capacitor/core';
import { create } from 'zustand';
import { isNativeApp } from './env';
import { PhoneFile, type MediaItem } from './cameraBackup';

interface SharedItem {
  uri: string;
  name: string;
  size: number;
  mime: string;
}
interface Native {
  takeShared(): Promise<{ items: SharedItem[] }>;
}
const native = isNativeApp ? registerPlugin<Native>('ShareTarget') : null;

/** Files other apps sent to TeleVault ("Share" in Gallery), waiting for a folder choice. */
export const useIncoming = create<{
  items: SharedItem[] | null;
  set: (i: SharedItem[] | null) => void;
}>((set) => ({ items: null, set: (items) => set({ items }) }));

/** Picks up newly shared files now and whenever the app comes to the front. */
export function startShareTarget(): () => void {
  if (!native) return () => undefined;
  const check = async () => {
    try {
      const { items } = await native.takeShared();
      if (items.length > 0) {
        const cur = useIncoming.getState().items ?? [];
        useIncoming.getState().set([...cur, ...items]);
      }
    } catch {
      // Not available: nothing to receive.
    }
  };
  void check();
  const vis = () => document.visibilityState === 'visible' && void check();
  document.addEventListener('visibilitychange', vis);
  return () => document.removeEventListener('visibilitychange', vis);
}

/** Turns shared items into uploadable files. Unknown sizes are measured by reading the file. */
export async function toFiles(items: SharedItem[]): Promise<File[]> {
  const out: File[] = [];
  for (const it of items) {
    const media: MediaItem = {
      id: 0,
      uri: it.uri,
      kind: it.mime.startsWith('video/') ? 'video' : 'image',
      name: it.name,
      mime: it.mime,
      size: it.size,
      dateAdded: 0,
      takenAt: Date.now(),
    };
    if (it.size > 0) {
      out.push(new PhoneFile(media) as unknown as File);
    } else {
      const blob = await new PhoneFile(media).asBlob();
      if (blob) out.push(new File([blob], it.name, { type: it.mime }));
    }
  }
  return out;
}
