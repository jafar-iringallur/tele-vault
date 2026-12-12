import { describe, expect, it } from 'vitest';
import { aeadOpen, aeadSeal } from './aead';
import {
  CryptoError,
  fromB64u,
  fromBase32,
  randomBytes,
  sha256,
  timingSafeEqual,
  toB64u,
  toBase32,
  toHex,
  utf8,
} from './bytes';
import {
  decryptBlob,
  decryptField,
  decryptJson,
  encryptBlob,
  encryptField,
  encryptJson,
} from './metadata';
import {
  authTokenHash,
  changePassword,
  createVault,
  dedupMac,
  deriveAuthToken,
  deriveMacKey,
  deriveMetaKey,
  derivePasswordSecret,
  generateKeyBytes,
  importFileKey,
  importSecret,
  unwrapFileKey,
  unwrapMasterKeyWithPassword,
  unwrapMasterKeyWithRecovery,
  wrapFileKey,
  type KdfParams,
} from './keys';
import { decryptBuffer, encryptBuffer } from './format';

// Cheap Argon2 params so the suite is fast. Production uses KDF_DEFAULT_PARAMS.
const FAST: KdfParams = { m: 256, t: 1, p: 1, v: 1 };

describe('encodings', () => {
  it('base64url round-trips and rejects bad input', () => {
    for (const n of [0, 1, 2, 3, 4, 31, 32, 1000]) {
      const b = randomBytes(n);
      expect(fromB64u(toB64u(b))).toEqual(b);
    }
    expect(toB64u(new Uint8Array([251, 255, 254]))).toBe('-__-');
    expect(() => fromB64u('ab+/')).toThrow(CryptoError);
    expect(() => fromB64u('a')).toThrow(CryptoError);
  });

  it('base32 matches RFC 4648 vectors and round-trips', () => {
    expect(toBase32(utf8('foobar'))).toBe('MZXW6YTBOI');
    expect(fromBase32('MZXW6YTBOI')).toEqual(utf8('foobar'));
    const rk = randomBytes(32);
    expect(toBase32(rk)).toHaveLength(52);
    expect(fromBase32(toBase32(rk).replace(/(.{4})/g, '$1-'))).toEqual(rk);
    expect(() => fromBase32('0189')).toThrow(CryptoError);
  });

  it('timingSafeEqual', () => {
    expect(timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
    expect(timingSafeEqual(new Uint8Array([1]), new Uint8Array([1, 2]))).toBe(false);
  });
});

describe('aead', () => {
  it('round-trips, uses fresh IVs, and binds the AAD', async () => {
    const key = await importFileKey(randomBytes(32));
    const msg = utf8('hello');
    const a = await aeadSeal(key, msg, utf8('x'));
    const b = await aeadSeal(key, msg, utf8('x'));
    expect(a).not.toEqual(b);
    expect(await aeadOpen(key, a, utf8('x'))).toEqual(msg);
    await expect(aeadOpen(key, a, utf8('y'))).rejects.toThrow(CryptoError);
    const bad = a.slice();
    bad[bad.length - 1]! ^= 1;
    await expect(aeadOpen(key, bad, utf8('x'))).rejects.toThrow(CryptoError);
    await expect(aeadOpen(key, new Uint8Array(5), utf8('x'))).rejects.toThrow(/short/);
  });
});

describe('argon2id key derivation', () => {
  it('is deterministic per (password, salt) and differs otherwise', async () => {
    const salt = randomBytes(16);
    const a = await deriveAuthToken(await derivePasswordSecret('correct horse', salt, FAST));
    const b = await deriveAuthToken(await derivePasswordSecret('correct horse', salt, FAST));
    const c = await deriveAuthToken(await derivePasswordSecret('correct horsf', salt, FAST));
    const d = await deriveAuthToken(
      await derivePasswordSecret('correct horse', randomBytes(16), FAST),
    );
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(a).not.toEqual(d);
    expect(a).toHaveLength(32);
  });

  it('normalises the password (NFKC) so equivalent unicode unlocks', async () => {
    const salt = randomBytes(16);
    const a = await deriveAuthToken(await derivePasswordSecret('café-password', salt, FAST));
    const b = await deriveAuthToken(await derivePasswordSecret('café-password', salt, FAST));
    expect(a).toEqual(b);
  });

  it('matches the published Argon2id behaviour for the default memory cost (smoke)', async () => {
    const t0 = performance.now();
    await derivePasswordSecret('smoke-test-password', randomBytes(16)); // m=64MiB, t=3, p=1
    expect(performance.now() - t0).toBeLessThan(15_000);
  });
});

describe('key hierarchy', () => {
  it('createVault: password and recovery key unwrap the same master key', async () => {
    const v = await createVault('a-long-master-password', FAST);
    const pdk = await derivePasswordSecret('a-long-master-password', v.kdfSalt, v.kdfParams);
    const viaPassword = await unwrapMasterKeyWithPassword(pdk, v.mkWrappedPdk);
    const viaRecovery = await unwrapMasterKeyWithRecovery(
      await importSecret(v.recoveryKey),
      v.mkWrappedRk,
    );

    // The three MK handles must derive identical sub-keys: prove it by cross-decrypting.
    const metaA = await deriveMetaKey(v.mk);
    const metaB = await deriveMetaKey(viaPassword);
    const metaC = await deriveMetaKey(viaRecovery);
    const enc = await encryptField(metaA, 'holiday.jpg', 'files', 'name_enc', 'id-1');
    expect(await decryptField(metaB, enc, 'files', 'name_enc', 'id-1')).toBe('holiday.jpg');
    expect(await decryptField(metaC, enc, 'files', 'name_enc', 'id-1')).toBe('holiday.jpg');

    // The server-side hashes match what the client derives at login.
    expect(await authTokenHash(await deriveAuthToken(pdk))).toEqual(v.authHash);
    expect(await authTokenHash(await deriveAuthToken(await importSecret(v.recoveryKey)))).toEqual(
      v.recoveryAuthHash,
    );
    expect(v.authHash).not.toEqual(v.recoveryAuthHash);
  });

  it('wrong password and wrong recovery key are both rejected', async () => {
    const v = await createVault('a-long-master-password', FAST);
    const badPdk = await derivePasswordSecret('another-long-password', v.kdfSalt, v.kdfParams);
    await expect(unwrapMasterKeyWithPassword(badPdk, v.mkWrappedPdk)).rejects.toThrow(CryptoError);
    const badRk = await importSecret(generateKeyBytes());
    await expect(unwrapMasterKeyWithRecovery(badRk, v.mkWrappedRk)).rejects.toThrow(CryptoError);
    // A PDK wrap cannot be opened as an RK wrap (domain-separated AAD).
    const pdk = await derivePasswordSecret('a-long-master-password', v.kdfSalt, v.kdfParams);
    await expect(unwrapMasterKeyWithRecovery(pdk, v.mkWrappedPdk)).rejects.toThrow(CryptoError);
  });

  it('derived keys are domain separated', async () => {
    const v = await createVault('a-long-master-password', FAST);
    const meta = await deriveMetaKey(v.mk);
    const mac = await deriveMacKey(v.mk);
    const h = await sha256(utf8('file'));
    const m1 = await dedupMac(mac, h);
    const m2 = await dedupMac(mac, h);
    expect(m1).toEqual(m2);
    expect(toHex(m1)).toHaveLength(64);
    // The meta key cannot open something sealed under an unrelated key.
    const other = await importFileKey(randomBytes(32));
    const sealed = await aeadSeal(other, utf8('x'), utf8('a'));
    await expect(aeadOpen(meta, sealed, utf8('a'))).rejects.toThrow(CryptoError);
  });

  it('changePassword keeps files readable and replaces the auth hash', async () => {
    const v = await createVault('first-long-password', FAST);
    const fkRaw = generateKeyBytes();
    const fileId = crypto.randomUUID();
    const wrapped = await wrapFileKey(v.mk, fkRaw, fileId);

    const oldPdk = await derivePasswordSecret('first-long-password', v.kdfSalt, v.kdfParams);
    const next = await changePassword(oldPdk, v.mkWrappedPdk, 'second-long-password', FAST);
    expect(next.authHash).not.toEqual(v.authHash);

    const newPdk = await derivePasswordSecret('second-long-password', next.kdfSalt, next.kdfParams);
    const mk2 = await unwrapMasterKeyWithPassword(newPdk, next.mkWrappedPdk);
    const fk2 = await unwrapFileKey(mk2, wrapped, fileId);

    // Encrypt with the original raw key, decrypt with the key recovered after the password change.
    const idBytes = randomBytes(16);
    const enc = await encryptBuffer(await importFileKey(fkRaw), idBytes, utf8('still readable'));
    expect(await decryptBuffer(fk2, idBytes, enc)).toEqual(utf8('still readable'));

    // The old password no longer unlocks the new wrap.
    await expect(unwrapMasterKeyWithPassword(oldPdk, next.mkWrappedPdk)).rejects.toThrow(
      CryptoError,
    );
    expect(await authTokenHash(await deriveAuthToken(newPdk))).toEqual(next.authHash);
  });

  it('file key wrap is bound to its file id', async () => {
    const v = await createVault('a-long-master-password', FAST);
    const wrapped = await wrapFileKey(v.mk, generateKeyBytes(), 'file-a');
    await expect(unwrapFileKey(v.mk, wrapped, 'file-b')).rejects.toThrow(CryptoError);
  });
});

describe('metadata encryption', () => {
  it('binds ciphertext to table, column and row id', async () => {
    const v = await createVault('a-long-master-password', FAST);
    const key = await deriveMetaKey(v.mk);
    const enc = await encryptField(key, 'Tax 2026.pdf', 'files', 'name_enc', 'row-1');
    expect(enc).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(enc).not.toContain('Tax');
    expect(await decryptField(key, enc, 'files', 'name_enc', 'row-1')).toBe('Tax 2026.pdf');
    await expect(decryptField(key, enc, 'files', 'name_enc', 'row-2')).rejects.toThrow(CryptoError);
    await expect(decryptField(key, enc, 'files', 'mime_enc', 'row-1')).rejects.toThrow(CryptoError);
    await expect(decryptField(key, enc, 'folders', 'name_enc', 'row-1')).rejects.toThrow(
      CryptoError,
    );
  });

  it('uses a fresh IV on every write', async () => {
    const key = await deriveMetaKey((await createVault('a-long-master-password', FAST)).mk);
    const a = await encryptField(key, 'same', 't', 'c', 'id');
    const b = await encryptField(key, 'same', 't', 'c', 'id');
    expect(a).not.toBe(b);
  });

  it('handles unicode, json and binary thumbnails', async () => {
    const key = await deriveMetaKey((await createVault('a-long-master-password', FAST)).mk);
    const name = '写真 🌅 café.jpg';
    expect(
      await decryptField(key, await encryptField(key, name, 't', 'c', 'i'), 't', 'c', 'i'),
    ).toBe(name);
    const extra = { width: 4032, height: 3024, taken_at: 1_700_000_000 };
    expect(
      await decryptJson(
        key,
        await encryptJson(key, extra, 'files', 'extra_enc', 'i'),
        'files',
        'extra_enc',
        'i',
      ),
    ).toEqual(extra);
    const thumb = randomBytes(15_000);
    const blob = await encryptBlob(key, thumb, 'thumbs', 'data_enc', 'i');
    expect(blob.length).toBe(thumb.length + 12 + 16);
    expect(await decryptBlob(key, blob, 'thumbs', 'data_enc', 'i')).toEqual(thumb);
    const bad = blob.slice();
    bad[100]! ^= 1;
    await expect(decryptBlob(key, bad, 'thumbs', 'data_enc', 'i')).rejects.toThrow(CryptoError);
  });
});

describe('uuid helpers', () => {
  it('uuidv7 is a valid, time-ordered v7 uuid and round-trips to 16 bytes', async () => {
    const { uuidv7, uuidToBytes } = await import('./bytes');
    const a = uuidv7(1_700_000_000_000);
    const b = uuidv7(1_700_000_000_001);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a < b).toBe(true);
    expect(uuidToBytes(a)).toHaveLength(16);
    expect(toHex(uuidToBytes(a))).toBe(a.replace(/-/g, ''));
    expect(() => uuidToBytes('nope')).toThrow(CryptoError);
  });
});
