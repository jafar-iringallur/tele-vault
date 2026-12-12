import { GCM_IV_SIZE, GCM_TAG_SIZE } from '../constants';
import { CryptoError, bs, concat, randomBytes } from './bytes';

/** AES-256-GCM with a fresh random IV. Output layout: iv[12] || ciphertext || tag[16]. */
export async function aeadSeal(
  key: CryptoKey,
  plaintext: Uint8Array,
  aad: Uint8Array,
): Promise<Uint8Array> {
  const iv = randomBytes(GCM_IV_SIZE);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: bs(iv), additionalData: bs(aad) },
      key,
      bs(plaintext),
    ),
  );
  return concat(iv, ct);
}

/** Inverse of aeadSeal. Any failure is reported as tampering; no partial plaintext is returned. */
export async function aeadOpen(
  key: CryptoKey,
  blob: Uint8Array,
  aad: Uint8Array,
): Promise<Uint8Array> {
  if (blob.length < GCM_IV_SIZE + GCM_TAG_SIZE) throw new CryptoError('ciphertext too short');
  const iv = blob.subarray(0, GCM_IV_SIZE);
  const ct = blob.subarray(GCM_IV_SIZE);
  try {
    return new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: bs(iv), additionalData: bs(aad) },
        key,
        bs(ct),
      ),
    );
  } catch {
    throw new CryptoError('authentication failed: data is corrupted or has been tampered with');
  }
}
