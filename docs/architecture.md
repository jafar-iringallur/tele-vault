# Architecture

TeleVault is a zero-knowledge drive: the server side never holds a key or a readable byte.

## Components

| Part                | Where                    | Responsibility                                                          |
| ------------------- | ------------------------ | ----------------------------------------------------------------------- |
| Web app (React PWA) | `apps/web`               | UI, Argon2id, all encryption and decryption, upload and download queues |
| Worker (Hono)       | `workers/api`            | Authentication, encrypted metadata API on D1, Telegram Bot API proxy    |
| Shared package      | `packages/shared`        | File format, crypto primitives, request schemas, constants              |
| D1 database         | `workers/api/migrations` | Encrypted metadata, one vault row, failed-auth counters                 |
| Telegram channel    | your private channel     | Encrypted file parts, one message per part                              |

One Worker serves both the static web app (Workers static assets, SPA fallback) and the API
(`/v1/*`, `/health`), so the browser only ever talks to its own origin.

## Key hierarchy

```
master password ──NFKC + Argon2id(salt, m=64 MiB, t=3, p=1)──▶ password key (PDK)
recovery key (random 32 bytes, shown once) ───────────────────▶ recovery key (RK)

MK  = random 32-byte master key, generated once at setup
vault stores  wrap(MK, PDK)  and  wrap(MK, RK)        (AES-256-GCM, domain-separated AAD)

HKDF(MK, "tv/meta/v1") ─▶ key that encrypts folder and file metadata
HKDF(MK, "tv/mac/v1")  ─▶ key for the duplicate-detection MAC
HKDF(PDK, "tv/auth/v1") ─▶ API bearer token (server stores only its SHA-256)
file key (FK)          ─▶ random per file, stored wrapped by MK
```

Changing the master password re-wraps MK; files are not re-encrypted. Keys are imported into
WebCrypto as non-extractable. By default they also persist across page loads as opaque IndexedDB
CryptoKey handles ("Keep me unlocked on this device", up to 7 days idle, see
`apps/web/src/lib/deviceSession.ts`); script on the page can use them but can never read the key
bytes, and the API token is stored encrypted under them. Locking, turning the option off or expiry
deletes the record. With the option off, keys live only in memory and are discarded after 15
minutes of inactivity or a refresh.

## File format v1

```
header (32 bytes): "TVLT" | version | reserved | chunk size (u32 BE) | nonce prefix (8) | zeros
then N chunks, each AES-256-GCM(FK):  1 MiB plaintext + 16-byte tag
  nonce  = 8-byte prefix || 4-byte chunk counter
  AAD    = file id || chunk index || isLast flag
```

Binding the counter and the last-chunk flag into each chunk authenticates order and length, so
reordering, dropping or truncating chunks is detected. An empty file has exactly one chunk.

Telegram bots can download at most 20 MB per file, so the encrypted stream is cut into **parts** of
at most 19 chunks (19,923,280 bytes). Each part is one Telegram message holding an opaque file
named `<uuid>.<n>.tv`; its message id and file id are recorded in D1.

## Flows

**Setup** (once): browser checks the bot through `GET /v1/tg/check` (needs `SETUP_SECRET`), generates
MK and the recovery key, wraps them, derives the auth token and creates the vault with
`POST /v1/vault/setup` (needs `SETUP_SECRET`, refused if a vault exists).

**Unlock**: browser fetches the public KDF salt and parameters, derives PDK, unwraps MK and calls the
API with the derived token. A wrong password never reaches the server as anything but a wrong token.

**Upload**: hash for duplicate detection, encrypt chunk by chunk, group into parts, `POST /v1/tg/upload`
per part (Worker forwards to `sendDocument`), then write the encrypted file record to D1. Telegram
flood limits surface as `429 flood_wait` and the client waits and retries.

**Download / preview**: read the file record, fetch each part through `GET /v1/tg/file` (the Worker
streams `getFile`), verify and decrypt chunk by chunk, and hand the result to the page as a `blob:`
URL or a file save.

**Sync**: every record has a revision number; clients keep an encrypted IndexedDB mirror and fetch
only changes since their last revision.

## Threat model

Protects against: a curious or compromised Cloudflare account or Telegram, database leaks, and
network attackers. They see ciphertext, opaque ids, sizes and timing only.

Does not protect against: malware or a malicious browser extension on your device, a weak master
password (Argon2id slows guessing but cannot save "password123"), or loss of the channel
(Telegram could delete it). Metadata leakage that remains: number of files, approximate sizes, and
upload times.

Hardening in the Worker: constant-time secret and token comparison, per-IP rate limiting of failed
logins and setup guesses, strict request validation (zod) with size limits, bot token scrubbed from
errors, `Cache-Control: no-store` on API responses, and CORS disabled by default. The static
assets ship a strict Content-Security-Policy (`apps/web/public/_headers`).
