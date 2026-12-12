import { registerPlugin } from '@capacitor/core';
import { isNativeApp } from './env';

interface KeepAlive {
  update(o: { active: boolean; text: string }): Promise<void>;
}
const native = isNativeApp ? registerPlugin<KeepAlive>('TransferService') : null;

let last = '';
/** Tells Android to keep TeleVault running (with a notification) while files transfer. */
export function setTransferNotice(active: boolean, text: string): void {
  if (!native) return;
  const key = active ? text : '';
  if (key === last) return;
  last = key;
  void native.update({ active, text }).catch(() => undefined);
}

interface ShareOut {
  begin(o: { name: string }): Promise<{ id: string; name: string }>;
  append(o: { id: string; name: string; data: string }): Promise<void>;
  discard(o: { id: string }): Promise<void>;
  share(o: { items: { id: string; name: string; mime: string }[] }): Promise<void>;
}
export const shareOut = native ? registerPlugin<ShareOut>('ShareOut') : null;
export const canSendCopy = shareOut !== null;

/** Bytes to base64 without building one huge string. */
export function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}
