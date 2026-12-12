import { aeadOpen, aeadSeal } from './aead';
import { bs, fromUtf8, randomBytes, toB64u, utf8 } from './bytes';
import { generateKeyBytes, importFileKey, type Secret } from './keys';

/**
 * Share links. A link is /s/<id>#<key>: the key (after #) never reaches the server. It opens the
 * share's payload (file names, sizes and the per-file keys). With a password, the key is wrapped by
 * a key made from the password instead and the link carries no key at all.
 */

const aad = (what: string, id: string) => utf8(`shares:${what}:${id}`);

/** 128-bit random link id, 22 base64url characters. */
export const newShareId = (): string => toB64u(randomBytes(16));
export const generateShareKey = (): Uint8Array => generateKeyBytes();

export interface SharePayloadItem {
  id: string;
  /** Path of the folder holding it, relative to the shared folder ('' for a single file). */
  dir: string;
  name: string;
  mime: string;
  kind: string;
  size: number;
  /** Raw 32-byte file key, base64url. */
  fk: string;
}
export interface SharePayload {
  v: 1;
  title: string;
  items: SharePayloadItem[];
}

export async function sealSharePayload(
  skRaw: Uint8Array,
  id: string,
  payload: SharePayload,
): Promise<Uint8Array> {
  return aeadSeal(await importFileKey(skRaw), utf8(JSON.stringify(payload)), aad('payload', id));
}

export async function openSharePayload(
  skRaw: Uint8Array,
  id: string,
  blob: Uint8Array,
): Promise<SharePayload> {
  const raw = await aeadOpen(await importFileKey(skRaw), blob, aad('payload', id));
  const p = JSON.parse(fromUtf8(raw)) as SharePayload;
  if (p.v !== 1 || !Array.isArray(p.items)) throw new Error('unsupported share format');
  return p;
}

/** The owner keeps the share key sealed under their metadata key, so Copy link works later. */
export const sealShareKeyForOwner = (meta: CryptoKey, skRaw: Uint8Array, id: string) =>
  aeadSeal(meta, skRaw, aad('ownerkey', id));
export const openShareKeyForOwner = (meta: CryptoKey, blob: Uint8Array, id: string) =>
  aeadOpen(meta, blob, aad('ownerkey', id));

async function hkdf(secret: Secret, info: string, bits: number): Promise<Uint8Array> {
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: bs(new Uint8Array(0)), info: bs(utf8(info)) },
      secret.hkdf,
      bits,
    ),
  );
}

/**
 * From the Argon2id secret of a link password: a key that wraps the share key, and a proof the
 * server can check (it stores only the SHA-256 of the proof). Neither reveals the other.
 */
export async function sharePasswordMaterial(
  secret: Secret,
): Promise<{ wrap: CryptoKey; proof: Uint8Array }> {
  const [wrapRaw, proof] = await Promise.all([
    hkdf(secret, 'tv/share-wrap/v1', 256),
    hkdf(secret, 'tv/share-proof/v1', 256),
  ]);
  return { wrap: await importFileKey(wrapRaw), proof };
}

export const wrapShareKey = (wrap: CryptoKey, skRaw: Uint8Array, id: string) =>
  aeadSeal(wrap, skRaw, aad('skwrap', id));
export const unwrapShareKey = (wrap: CryptoKey, blob: Uint8Array, id: string) =>
  aeadOpen(wrap, blob, aad('skwrap', id));

/** The raw file key, for sealing into a share. Uses the same AAD as unwrapFileKey. */
export const openFileKeyRaw = (mk: Secret, blob: Uint8Array, fileId: string) =>
  aeadOpen(mk.aes, blob, utf8(`files:fk_wrapped:${fileId}`));
