/**
 * Named constants for the file format, Telegram limits and free-tier limits.
 * Spec rule 6: nothing here is hard-coded elsewhere.
 */

// ---- File format v1 ----------------------------------------------------
export const FILE_MAGIC = new Uint8Array([0x54, 0x56, 0x4c, 0x54]); // "TVLT"
export const FILE_FORMAT_VERSION = 1;
export const HEADER_SIZE = 32;
export const CHUNK_SIZE = 1_048_576; // 1 MiB plaintext per chunk
export const GCM_TAG_SIZE = 16;
export const GCM_IV_SIZE = 12;
export const NONCE_PREFIX_SIZE = 8;
export const ENC_CHUNK_SIZE = CHUNK_SIZE + GCM_TAG_SIZE; // 1,048,592
export const FILE_ID_BYTES = 16;
export const KEY_BYTES = 32;

// ---- Telegram Bot API limits ------------------------------------------
// Bots can upload 50 MB and download only 20 MB per file (getFile). Each encrypted part is one
// Telegram message, so a part must stay under the 20 MB download limit.
/** Encrypted size above which a file is split into several Telegram messages. */
export const TG_MAX_FILE_BYTES = 20_000_000;
/** Max chunks per part when splitting: 19 x 1,048,592 + 32 = 19,923,280 bytes. */
export const MAX_CHUNKS_PER_PART = 19;
/** Hard upload ceiling of the Bot API (sendDocument). Parts are far below it. */
export const TG_BOT_UPLOAD_LIMIT = 50_000_000;
/** Hard download ceiling of the Bot API (getFile). */
export const TG_BOT_DOWNLOAD_LIMIT = 20_000_000;

// ---- Key derivation ----------------------------------------------------
export const KDF_VERSION = 1;
export const KDF_DEFAULT_PARAMS = { m: 65_536, t: 3, p: 1, v: KDF_VERSION } as const;
export const KDF_SALT_BYTES = 16;

export const HKDF_INFO = {
  meta: 'tv/meta/v1',
  mac: 'tv/mac/v1',
  auth: 'tv/auth/v1',
} as const;

// ---- Metadata / API ----------------------------------------------------
export const MAX_THUMB_BYTES = 64 * 1024;
export const THUMBS_PER_REQUEST = 100;
export const BATCH_MAX_OPS = 100;
export const SYNC_PAGE_SIZE = 500;
export const MIN_PASSWORD_LENGTH = 12;

// ---- Auth rate limiting ------------------------------------------------
export const AUTH_MAX_FAILURES = 5;
export const AUTH_WINDOW_SECONDS = 15 * 60;

// ---- Free-tier budgets -------------------------------------------------
export const D1_MAX_BYTES = 500 * 1024 * 1024;
export const D1_WARN_BYTES = 400 * 1024 * 1024;
export const TRASH_RETENTION_DAYS = 30;
