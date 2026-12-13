# Decisions

Choices made where the development plan is silent (spec: "choose the simplest option that keeps every security rule").

1. **Empty files** have exactly one chunk: an empty plaintext with `isLast = 1`. Chunk count is `max(1, ceil(size / 1 MiB))`. This lets truncation of a zero-byte file be detected.
2. **Last-chunk detection** in streams: the final unit is the one before end-of-stream, so a file whose size is an exact multiple of 1 MiB ends with a full-size chunk flagged `isLast`.
3. **MK is imported twice, non-extractable** (AES-GCM for wrapping file keys, HKDF for sub-keys). Same for the password key and the recovery key. Raw bytes are zeroed right after import.
4. **Auth token** is the base64url of `HKDF(PDK, "tv/auth/v1")` (32 bytes). The Worker hashes the decoded bytes with SHA-256 and compares in constant time. The recovery token uses the same info string under the RK, and is accepted only by `POST /v1/vault/recover`.
5. **AAD for wrapped keys** is domain-separated: `vault:mk_wrapped_pdk:1`, `vault:mk_wrapped_rk:1`, `files:fk_wrapped:<fileId>`.
6. **Passwords are NFKC-normalised** before Argon2id so the same password typed on different keyboards/OSes unlocks.
7. **Auth rate limit** uses fixed 15-minute windows keyed by `CF-Connecting-IP` (`auth_failures`, migration 0002).
8. **Recovery key display** is base32 (52 chars, grouped by 4). The 24-word form is deferred to the setup wizard (Phase 1).

## Phase 1

9. **Telegram via the Bot API, not a user login (plan revised).** No phone, code, 2FA, `api_id` or MTProto in the app. A bot made with @BotFather stores the encrypted parts in a private channel. The bot token (`TG_BOT_TOKEN`, a Worker secret) and channel id (`TG_CHAT_ID`) never reach the browser; the Worker proxies `sendDocument`, `getFile` and `deleteMessage` behind the vault bearer token. A leaked token exposes only ciphertext, and never your personal Telegram account.
10. **Bot limits shape the format.** Bots upload up to 50 MB but download up to 20 MB per file. Each encrypted part is therefore one message of at most 19 chunks (19,923,280 bytes). Larger files become several parts. Because a part is fully buffered in memory, a failed upload or download is simply retried. Telegram's `file_id` is stored per part (`tg_parts.fileId`) next to `msgId`. Scope for now: images and other small files.
11. **Hashing and chunk encryption run on the main thread for now.** WebCrypto AES-GCM is already off-thread, and hash-wasm SHA-256 is fast; only Argon2id (the slow step) runs in a Web Worker. A worker pool arrives with thumbnails in Phase 2.
12. **Duplicate check hashes the file in a first read pass** before uploading, so the prompt appears before any bytes leave the device. "Keep both" stores the second copy with no `dedup_mac` (the unique index allows one live row per MAC).
13. **TanStack Query is not used.** The encrypted IndexedDB mirror plus a Zustand store already hold all server data, so there is nothing for a request cache to add.
14. **Recovery-key step** offers Download (a text file), Copy and an "I have saved it" checkbox, instead of asking the user to retype groups of the key (which confused people). Continue stays disabled until the box is ticked or the key was downloaded or copied.
15. **Setup creates the vault before the recovery key is confirmed** (as in the plan's flow). If the user abandons the wizard after that step, the vault exists and the recovery key is only shown in that tab.
16. **Folder delete = trash the subtree in `/v1/batch` calls of up to 100**, then delete-forever removes Telegram messages first, then writes D1 tombstones, deepest folders first.
17. **Wrangler 4** (not 3): wrangler 3's workerd would not start on this macOS version.
18. **Flood control** comes back from the Worker as HTTP 429 `flood_wait` with `retryAfter`. The web client waits, shows the countdown, and retries without using up attempts. Uploads are spaced 3 s apart (bots may post about 20 messages a minute to one chat).
19. **Setup check.** `GET /v1/tg/check` (needs `X-Setup-Secret`) verifies the token, the channel, and that the bot is an administrator with post and delete rights, and lists what is wrong. The wizard runs it before asking for a master password.

## Release

20. **One Worker, one origin.** The Worker serves the built web app (static assets with SPA fallback) and the API, using `run_worker_first = ["/v1/*", "/health"]`. No CORS, no Pages project and no API URL to configure, which also makes the Deploy to Cloudflare button a single step. `ALLOWED_ORIGIN` is optional and, when unset, no cross-origin access is allowed.
21. **Configuration is secrets only.** `SETUP_SECRET`, `TG_BOT_TOKEN` and `TG_CHAT_ID` are not in `wrangler.toml`; the deploy form prompts for them from `.dev.vars.example`. D1 has no `database_id` in the repo, so Cloudflare provisions a fresh database per deployment.
22. **Setup secret hardening.** Both setup endpoints refuse to work when `SETUP_SECRET` is missing or shorter than 16 characters, and rate limit wrong guesses per IP (reusing `auth_failures` with a `setup:` key prefix).
23. **Strict CSP from `_headers`.** Scripts, connections, fonts and images are same-origin only (plus `blob:` for decrypted media and `wasm-unsafe-eval` for Argon2id). Inline style attributes are allowed because the UI positions swipe gestures with them.
24. **Dependency policy.** Production dependencies must pass `pnpm audit --prod` (checked in CI); Dependabot opens weekly update PRs.
25. **Stay unlocked across refreshes.** The master `Secret` (two non-extractable `CryptoKey`s) is stored in IndexedDB with the API token encrypted under it; the password and raw key bytes are never stored. Default on, 7 days idle, one switch (unlock screen, drawer, Settings). Trade-off: someone with access to the unlocked browser profile can open the vault, which is why it is described as for personal devices and easy to turn off.
26. **Install prompt.** `beforeinstallprompt` is captured and replayed from our own bottom sheet on Android; iOS gets the manual Share steps. It appears once per device after the vault opens and can be reopened from Settings. The manifest has PNG icons (any + maskable), and `apple-touch-icon` for iOS.

## 27. Thumbnails on device, stored encrypted in D1

Thumbnails (~480 px WebP/JPEG, ≤ ~25 KB) are made in the browser at upload, sealed with the metadata key (AAD bound to the file id) and stored in a D1 `thumbs` table. The grid fetches them in batches and caches the encrypted bytes in IndexedDB, so browsing never touches Telegram. Older images get a thumbnail on first view. Videos use a frame drawn through `<video>` + canvas; no ffmpeg.

## 28. Video streaming through the service worker

`public/stream-sw.js` (imported into the generated worker) answers Range requests for `/_stream/<fileId>`. It asks the page, which holds the keys, for the byte range over a MessageChannel; the page fetches and decrypts only the needed 1 MiB chunks and replies. Videos start immediately and seek. Without a controlling worker the player falls back to a full download. MP4 files need their index (moov) near the start or end to seek well.

## 29. Viewers

Custom image viewer (pinch, wheel, double-tap zoom, pan) and video player (seek bar, ±10 s, speed, volume, fullscreen, keyboard), with a top-bar Download button and a ⋮ menu (Download, Rename, Move, Trash) on desktop and phone.

## 30. Share links

A link is `/s/<id>#<key>`. The key (after `#`) never reaches the server; it opens a payload (names, sizes, per-file keys) stored encrypted in the `shares` table. The recipient's browser fetches the encrypted parts through public Worker routes (`/v1/public/share/:id`, `/part`), which authorise each part against the link's file list, so Telegram file ids and the bot token stay on the server. Decryption happens in the recipient's browser.

- **Many links per item**, each with its own expiry and optional password. Expiry can be edited; deleting a link stops it at once. To change a password, make a new link.
- **Expiry:** 1/7/30 (default)/90 days, a custom date, or never. Enforced by the Worker on every request.
- **Password:** the key is wrapped by an Argon2id-derived key and the link carries no key. The server stores only a SHA-256 of a separate proof, and rate-limits wrong guesses per link and IP.
- **Folders:** chosen when the link is made. _Snapshot_ shows the files in the folder at that moment; _live_ also shows files added later. A live link works by the owner's app re-sealing the payload (same key) and sending the new file list when the folder changes, because only the owner holds the keys of new files. So new files appear while TeleVault is open on one of the owner's devices. Max 500 files. Trashing a file removes it from either kind.
- **Owner:** keeps each link key sealed under their metadata key, so Copy link works later.
- **Limits:** revoking cannot recall a file someone already saved; a link without a password works for anyone holding the full URL.

**Selections.** A link can also cover a hand-picked selection of files and folders (kind `selection`, no single target). Selected folders expand into their files and keep their folder names; loose files sit at the top. It is always a snapshot (no "live"), has a title the owner can set, and cannot be edited afterwards: make a new link instead. Migration `0005_share_selection.sql` rebuilds the `shares` table to allow the new kind.

## 31. HEIC previews and screen wake lock

- **HEIC:** most browsers cannot decode iPhone HEIC photos. A WASM decoder (`libheif-js`, about 2 MB) is loaded on first need and converts to JPEG in the browser, for thumbnails (on upload, and for old files through the existing backfill), the viewer, and share pages. Downloads still give the original HEIC. The chunk is excluded from the service worker precache and cached when first used.
- **Uploads with the screen off:** a page is frozen when the screen sleeps, and the web has no reliable background upload that keeps keys in the page (Background Fetch is Android-only and would put keys in the service worker). So the app holds a Screen Wake Lock while transfers are queued or running (re-taken when the tab becomes visible again) and tells the user to keep TeleVault open. Unfinished uploads still resume on return. True background upload would need a native app.

## 32. Android app (Capacitor) and camera backup

- **Same UI, same repo.** `apps/android` wraps the web build in a Capacitor shell, so there is one copy of the encryption and upload code. Only the media listing is native (`CameraBackupPlugin`).
- **Server address.** The app has no fixed backend: the first screen asks for the Worker URL (saved on the device). Share links are built from that URL, not the app's own origin.
- **CORS.** The Worker now also allows the app's origin `https://localhost`, in addition to the optional `ALLOWED_ORIGIN`. The API uses bearer tokens, not cookies, so this adds no ambient authority.
- **Camera backup.** Lists `DCIM/Camera` through MediaStore, streams each file from its content URI through the normal upload pipeline into a top-level "Camera backup" folder, and remembers handled media ids so nothing is sent twice. Duplicates are skipped silently. Settings: photos, videos, Wi-Fi only, and whether to include photos already on the phone.
- **Optional `TG_API_BASE`.** Lets the Worker talk to a self-hosted Bot API server (or a test double) instead of api.telegram.org.

## 33. Automatic camera backup on Android

- **Trigger, not polling.** WorkManager watches MediaStore (`addContentUriTrigger`) and wakes the app only after a new photo or video appears. Constraints follow the settings: unmetered vs any network, charging only, battery not low. A 30 s settle delay batches bursts. The job re-queues itself after every wake.
- **Same code, hidden page.** The woken job hands off to an expedited job that loads the bundled web app in a hidden WebView (`?bg=1`). The same TypeScript resumes the remembered device session (see "Keep me unlocked"), encrypts and uploads. Keys never leave the web layer; native code only lists media and serves content URIs (MediaStore only) to the page.
- **Stands aside when the app is open** (the open app already backs up on resume); a re-check is queued for later.
- **Limits.** If the 7-day device session has expired the job posts "Open TeleVault to unlock" instead of uploading. Android 14 "selected photos only" access is not supported. Plain-http servers work only in debug builds.

## 34. Share to TeleVault and the Android back button

- **Share target.** The app registers for `SEND` and `SEND_MULTIPLE` (any file type). `ShareTargetPlugin` keeps the shared content URIs until the web layer collects them (on unlock and each time the app comes forward). Nothing uploads without the user: a "Save to TeleVault" sheet shows the files and the destination (last used folder, change, or make a new one), then the normal upload pipeline runs, including the duplicate prompt. Files are read straight from the sender's content URI, so the read grant lasts only while the app stays alive; the sheet asks the user to keep TeleVault open.
- **Back button.** Capacitor core does not handle it; `@capacitor/app` is added and one listener closes an open sheet or dialog, else goes back one screen (the photo viewer is a screen, so this closes it), else goes to the top, and only exits from the top screen.

## 35. New branding: cloud-diamond logo, purple-to-blue palette

- The logo is the cloud-diamond on a purple (#A359FA) to blue (#49A0FC) squircle. Icons are cut from the supplied artwork with transparent corners (web icons, favicon, Android launcher). The adaptive Android icon uses the extracted glyph over a gradient layer; maskable and Apple icons are full-bleed.
- The accent colour moved to indigo (#6A5CF8 light, #8A84FF dark) to sit between the two ends of the gradient; sign-in screens use the full gradient. In-app logo is `public/logo.png`.

## 36. Folder picker, transfer keep-alive, and "Send a copy"

- **Folder picker.** Phone "Save to TeleVault" and "Move to" share one Drive-style `FolderPicker` sheet: open folders to go inside, a path bar and back arrow to go up, "New folder" pinned at the top (creates in the level being viewed, so All files means the root), and a button naming the exact destination. The old flat list hid "New folder" behind a long list, and the name dialog opened underneath the sheet (dialogs now sit above sheets).
- **Keep-alive.** While any upload or preparation is queued or running, the web layer starts `TransferService`, a foreground service (dataSync) that only shows a "Uploading N files…" notification. It keeps the process alive so the WebView is not frozen after switching apps. It does not survive the app being killed; the shared-file read grant dies with the app anyway.
- **Send a copy.** `ShareOutPlugin` receives the decrypted file in 512 KB pieces into `cache/share-out/<id>/<name>` (cleared on every app start), then opens `Intent.createChooser` with `FileProvider` URIs and a read grant. Works for several files at once; a warning appears above 500 MB because the whole copy must fit in phone storage. "Share link" is the older link-sharing feature.

## 37. App lock and folder lock

- **App lock (Android app).** `AppLockPlugin` uses the system `BiometricPrompt` (fingerprint or face, with the phone's PIN, pattern or password as the fallback). TeleVault only learns whether it was accepted. It is optional, in Settings. Turning it on or off needs the phone's lock once. A cold start always asks; after leaving the app it asks again after "Right away", 1 minute (default, so the photo picker and share sheet do not re-ask) or 5 minutes. While on, `FLAG_SECURE` hides the app from screenshots and the recents view. The lock screen is a full-screen overlay above the whole app, including the sign-in screens.
- **Folder lock (all platforms).** A locked folder shows a plain folder icon, "Locked" instead of a count, and no cover image; its contents are hidden from the folder view, search, Starred and the viewer until the master password is entered (checked locally by `verifyPassword`, which unwraps the master key without changing the session). Download and "Share link" of a locked folder ask too. Opened folders close again on vault lock, app lock, or after the page was hidden for a minute.
- **Where the flag lives.** In the folder's encrypted name, as a hidden private-use prefix (``), so it syncs between devices with no server or schema change and the server still sees nothing. Older apps would show the stray character but still work.
- **What it is not.** Folder lock is a screen lock, not extra encryption: the vault key is already in memory on an unlocked device, so it protects against someone browsing your open app, not against someone with the unlocked vault and the code.

## 38. People (face recognition) and the move to AGPL-3.0

- **Licence.** TeleVault is AGPL-3.0-or-later from this change on, because the face pipeline is Ente Photos' method and code (AGPL-3.0) and its detector is YOLOv5-face (GPL-3.0). Releases up to v1.0.3 stay MIT. `NOTICE` lists the third-party works.
- **On device only.** Detection (YOLOv5s-face, 640x640), alignment to 112x112 from five landmarks, and a 192-d MobileFaceNet embedding all run in a Web Worker (`apps/web/src/lib/faces`, onnxruntime-web WASM, one thread). Nothing is analysed on the server.
- **Models.** 37 MB, not in the repo or the APK. The Worker relays them from `FACE_MODEL_BASE` (default: a GitHub release) because the host sends no CORS headers and static assets are capped at 25 MB; the app verifies SHA-256 and keeps them in Cache Storage. They must be uploaded to that release before the feature works for users.
- **What the server stores.** `face_rows` (migration 0006): one sealed blob per photo (boxes, landmarks, scores, 16-bit embeddings) and one per named person, each encrypted with the metadata key and bound to its id. The server cannot see face counts, names or which photos match. Delta sync by rev, like files.
- **Groups.** Clustering is local (cosine, 0.76 / 0.84 thresholds, Ente's quality filters) and kept sealed in IndexedDB. Only people the user names or merges sync, as lists of face ids; any device maps its own clusters onto them by overlap.
- **Privacy rules.** Opt-in per device. Photos in locked or trashed folders never show in People. "Delete face data" wipes local and server copies.
- **Quality of the source.** Full-size photos are the default: a new upload is scanned from the original file on the device right after it is registered (no download); older photos are downloaded and scanned only on Wi-Fi (the scan waits otherwise). There is no thumbnail path: a 480 px preview made blurry faces that matched the wrong people, so a photo that cannot be fetched (offline, no Wi-Fi) or decoded waits for a later pass, and files over 40 MB are skipped. Results from the old preview scan (no `full` mark, longest side ≤ 512 px) are scanned again; people named on them follow the new faces by box overlap.
- **Measured.** On 35 public-figure portraits: same-person similarity averaged 0.59, different-person 0.00 (no pair above 0.7), no mixed groups. About 350 ms a photo on a desktop. Not yet measured on a phone.
