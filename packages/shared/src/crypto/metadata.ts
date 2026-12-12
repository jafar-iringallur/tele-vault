import { aeadOpen, aeadSeal } from './aead';
import { fromB64u, fromUtf8, toB64u, utf8 } from './bytes';

/** AAD binds a ciphertext to its location: `<table>:<column>:<row id>`. */
export const metaAad = (table: string, column: string, rowId: string): Uint8Array =>
  utf8(`${table}:${column}:${rowId}`);

/** Encrypted text field: base64url(iv || ciphertext || tag). */
export async function encryptField(
  metaKey: CryptoKey,
  value: string,
  table: string,
  column: string,
  rowId: string,
): Promise<string> {
  return toB64u(await aeadSeal(metaKey, utf8(value), metaAad(table, column, rowId)));
}

export async function decryptField(
  metaKey: CryptoKey,
  encrypted: string,
  table: string,
  column: string,
  rowId: string,
): Promise<string> {
  return fromUtf8(await aeadOpen(metaKey, fromB64u(encrypted), metaAad(table, column, rowId)));
}

export const encryptJson = (
  metaKey: CryptoKey,
  value: unknown,
  table: string,
  column: string,
  rowId: string,
) => encryptField(metaKey, JSON.stringify(value), table, column, rowId);

export async function decryptJson<T = unknown>(
  metaKey: CryptoKey,
  encrypted: string,
  table: string,
  column: string,
  rowId: string,
): Promise<T> {
  return JSON.parse(await decryptField(metaKey, encrypted, table, column, rowId)) as T;
}

/** Binary blob (thumbnails): iv || ciphertext || tag. */
export const encryptBlob = (
  metaKey: CryptoKey,
  data: Uint8Array,
  table: string,
  column: string,
  rowId: string,
) => aeadSeal(metaKey, data, metaAad(table, column, rowId));

export const decryptBlob = (
  metaKey: CryptoKey,
  blob: Uint8Array,
  table: string,
  column: string,
  rowId: string,
) => aeadOpen(metaKey, blob, metaAad(table, column, rowId));
