# Progress

## Phase 0 — Foundations: done

`pnpm check` is green.

## Phase 1 — Core drive (MVP): code complete, acceptance not yet run

- [x] Worker: vault (params, setup, keys, recover, password, channel), folders, files, batch, sync (paged by rev), trash, export, usage, auth + rate limit
- [x] Worker tests on real SQL (13) and the bot proxy against a fake Telegram (10) and an opt-in live test against `wrangler dev` (real workerd + D1), passing
- [x] Setup wizard: setup secret, Telegram bot check, master password, recovery key with 3-group confirmation (no Telegram login)
- [x] Unlock screen, auto-lock (15 min), keys in memory only
- [x] Folder browsing: create, rename, move, trash, restore, delete forever; breadcrumbs; list view
- [x] Upload pipeline: streaming encryption, parts of at most 19 MB sent through the Worker bot proxy, D1 record, queue with progress, flood-wait countdown, retry with backoff, pending-record retry
- [x] Download to device through the chunk pipeline (File System Access API, or memory under 1 GB)
- [x] IndexedDB mirror + delta sync (on load, on focus, every 60 s)
- [x] Pipeline tests with a fake Telegram: round trip at 0 B, 1 B, 1 MiB, 3 MiB + 17, multi-part split, tamper detection, ciphertext-only check, dedup
- [x] Real Telegram verified (bot check, upload, download, delete) with an opt-in live test
- [x] Single-Worker deployment config, Deploy to Cloudflare button, security hardening and public-release docs
- [ ] Not yet verified on a real Cloudflare deployment

Acceptance for Phase 1 (3 GB file + 200 photos, downloaded on a second device with matching SHA-256; no readable names in D1 or Telegram) must be run by hand with a real bot. Revised scope: images first, parts of at most 19 MB (see decisions 9-10).
