import { argon2id } from 'hash-wasm';
import { HKDF_INFO, KDF_DEFAULT_PARAMS, KEY_BYTES } from '../constants';
import { aeadOpen, aeadSeal } from './aead';
import { CryptoError, bs, randomBytes, sha256, utf8 } from './bytes';

export interface KdfParams {
  m: number; // memory in KiB
  t: number; // iterations
  p: number; // parallelism
  v: number; // version
}

/**
 * A 32-byte secret imported twice, non-extractable: once for AES-GCM (wrapping) and once for HKDF
 * (deriving sub-keys). Used for the password key, recovery key and master key.
 */
export interface Secret {
  aes: CryptoKey;
  hkdf: CryptoKey;
}

export async function importSecret(raw: Uint8Array): Promise<Secret> {
  if (raw.length !== KEY_BYTES) throw new CryptoError('secret must be 32 bytes');
  const [aes, hkdf] = await Promise.all([
    crypto.subtle.importKey('raw', bs(raw), 'AES-GCM', false, ['encrypt', 'decrypt']),
    crypto.subtle.importKey('raw', bs(raw), 'HKDF', false, ['deriveKey', 'deriveBits']),
  ]);
  return { aes, hkdf };
}

export const generateKeyBytes = (): Uint8Array => randomBytes(KEY_BYTES);

/** Password key (PDK): Argon2id(password, salt). Never stored. */
export async function derivePasswordSecret(
  password: string,
  salt: Uint8Array,
  params: KdfParams = KDF_DEFAULT_PARAMS,
): Promise<Secret> {
  const raw = await argon2id({
    password: password.normalize('NFKC'),
    salt,
    parallelism: params.p,
    iterations: params.t,
    memorySize: params.m,
    hashLength: KEY_BYTES,
    outputType: 'binary',
  });
  try {
    return await importSecret(raw);
  } finally {
    raw.fill(0);
  }
}

async function hkdfBits(secret: Secret, info: string, length = KEY_BYTES): Promise<Uint8Array> {
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: bs(new Uint8Array(0)), info: bs(utf8(info)) },
    secret.hkdf,
    length * 8,
  );
  return new Uint8Array(bits);
}

/** Metadata key: encrypts names, mime types, extra JSON, thumbnails. */
export function deriveMetaKey(mk: Secret): Promise<CryptoKey> {
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: bs(new Uint8Array(0)), info: bs(utf8(HKDF_INFO.meta)) },
    mk.hkdf,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Dedup MAC key: HMAC over file hashes. */
export function deriveMacKey(mk: Secret): Promise<CryptoKey> {
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: bs(new Uint8Array(0)), info: bs(utf8(HKDF_INFO.mac)) },
    mk.hkdf,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign'],
  );
}

/** API bearer token from PDK (or RK for recovery). The Worker only stores its SHA-256. */
export const deriveAuthToken = (secret: Secret): Promise<Uint8Array> =>
  hkdfBits(secret, HKDF_INFO.auth);

export const authTokenHash = (token: Uint8Array): Promise<Uint8Array> => sha256(token);

/** HMAC(macKey, SHA-256(plaintext)) for duplicate detection. */
export async function dedupMac(
  macKey: CryptoKey,
  plaintextSha256: Uint8Array,
): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.sign('HMAC', macKey, bs(plaintextSha256)));
}

// ---- Wrapping ----------------------------------------------------------

const MK_PDK_AAD = utf8('vault:mk_wrapped_pdk:1');
const MK_RK_AAD = utf8('vault:mk_wrapped_rk:1');

export const wrapMasterKeyWithPassword = (pdk: Secret, mkRaw: Uint8Array) =>
  aeadSeal(pdk.aes, mkRaw, MK_PDK_AAD);
export const wrapMasterKeyWithRecovery = (rk: Secret, mkRaw: Uint8Array) =>
  aeadSeal(rk.aes, mkRaw, MK_RK_AAD);

async function unwrapMaster(key: CryptoKey, blob: Uint8Array, aad: Uint8Array): Promise<Secret> {
  const raw = await aeadOpen(key, blob, aad);
  try {
    return await importSecret(raw);
  } finally {
    raw.fill(0);
  }
}

export const unwrapMasterKeyWithPassword = (pdk: Secret, blob: Uint8Array) =>
  unwrapMaster(pdk.aes, blob, MK_PDK_AAD);
export const unwrapMasterKeyWithRecovery = (rk: Secret, blob: Uint8Array) =>
  unwrapMaster(rk.aes, blob, MK_RK_AAD);

const fkAad = (fileId: string) => utf8(`files:fk_wrapped:${fileId}`);

/** File key wrapped by MK, bound to its file id. */
export const wrapFileKey = (mk: Secret, fkRaw: Uint8Array, fileId: string) =>
  aeadSeal(mk.aes, fkRaw, fkAad(fileId));

export async function unwrapFileKey(
  mk: Secret,
  blob: Uint8Array,
  fileId: string,
): Promise<CryptoKey> {
  const raw = await aeadOpen(mk.aes, blob, fkAad(fileId));
  try {
    return await crypto.subtle.importKey('raw', bs(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
  } finally {
    raw.fill(0);
  }
}

export const importFileKey = (raw: Uint8Array): Promise<CryptoKey> =>
  crypto.subtle.importKey('raw', bs(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);

// ---- Vault setup / unlock ----------------------------------------------

export interface VaultSetupMaterial {
  kdfSalt: Uint8Array;
  kdfParams: KdfParams;
  mkWrappedPdk: Uint8Array;
  mkWrappedRk: Uint8Array;
  authHash: Uint8Array;
  recoveryAuthHash: Uint8Array;
  /** 32 random bytes; show to the user once (see toBase32) and never store. */
  recoveryKey: Uint8Array;
  /** Bearer token for the new vault, so setup can continue without a second Argon2 run. */
  authToken: Uint8Array;
  mk: Secret;
}

export async function createVault(
  password: string,
  params: KdfParams = KDF_DEFAULT_PARAMS,
): Promise<VaultSetupMaterial> {
  const kdfSalt = randomBytes(16);
  const recoveryKey = generateKeyBytes();
  const mkRaw = generateKeyBytes();
  try {
    const [pdk, rk] = await Promise.all([
      derivePasswordSecret(password, kdfSalt, params),
      importSecret(recoveryKey),
    ]);
    const authToken = await deriveAuthToken(pdk);
    const [mkWrappedPdk, mkWrappedRk, authHash, recoveryAuthHash, mk] = await Promise.all([
      wrapMasterKeyWithPassword(pdk, mkRaw),
      wrapMasterKeyWithRecovery(rk, mkRaw),
      authTokenHash(authToken),
      deriveAuthToken(rk).then(authTokenHash),
      importSecret(mkRaw),
    ]);
    return {
      kdfSalt,
      kdfParams: params,
      mkWrappedPdk,
      mkWrappedRk,
      authHash,
      recoveryAuthHash,
      recoveryKey,
      authToken,
      mk,
    };
  } finally {
    mkRaw.fill(0);
  }
}

/**
 * Re-wrap MK under a new password. No file is re-encrypted. The old wrap is opened only long
 * enough to re-wrap it (MK is non-extractable once unlocked), and the raw bytes are zeroed.
 */
export async function changePassword(
  oldPdk: Secret,
  oldMkWrappedPdk: Uint8Array,
  newPassword: string,
  params: KdfParams = KDF_DEFAULT_PARAMS,
) {
  const mkRaw = await aeadOpen(oldPdk.aes, oldMkWrappedPdk, MK_PDK_AAD);
  try {
    const kdfSalt = randomBytes(16);
    const pdk = await derivePasswordSecret(newPassword, kdfSalt, params);
    return {
      kdfSalt,
      kdfParams: params,
      mkWrappedPdk: await wrapMasterKeyWithPassword(pdk, mkRaw),
      authHash: await authTokenHash(await deriveAuthToken(pdk)),
    };
  } finally {
    mkRaw.fill(0);
  }
}
