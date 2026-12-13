# TeleVault

[![CI](https://github.com/jafar-iringallur/tele-vault/actions/workflows/ci.yml/badge.svg)](https://github.com/jafar-iringallur/tele-vault/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)

A private, zero-knowledge cloud drive that you host yourself, for free.

Your files are encrypted **in your browser** (AES-256-GCM) before they leave your device. The
encrypted pieces are stored in a **private Telegram channel** that only your own bot can reach, and
the folder structure lives, also encrypted, in **Cloudflare D1**. Nobody running the servers in
between (Cloudflare, Telegram) can read your files, file names or folders.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/jafar-iringallur/tele-vault)

<p align="center">
  <img src="docs/screenshots/desktop.png" alt="TeleVault on desktop" width="100%" />
</p>
<p align="center">
  <img src="docs/screenshots/mobile.png" alt="TeleVault on phone: files, viewer and settings" width="100%" />
</p>

<sub>Screenshots use generated sample images, not real data.</sub>

- Photo-gallery style drive: folders, search, starred, trash, drag-and-drop upload and a full-screen
  viewer
- **People:** faces are found and grouped on your device (nothing is sent anywhere), so you can name
  them, browse by person and search by name
- Share links with an expiry and optional password, plus password locks for the app and for folders
- Separate phone and desktop interfaces, light and dark themes, installable as a PWA
- [Android app](#android-app) with automatic camera backup
- One Cloudflare Worker serves the app and the API, so there is nothing else to host
- Runs on the free tiers of Cloudflare and Telegram
- Single user per deployment: you deploy your own copy and nobody else shares it

> **Status:** early release. It works end to end, but read [Limitations](#limitations) and keep a
> second copy of anything irreplaceable.

## Contents

- [How it works](#how-it-works)
- [Deploy your own](#deploy-your-own)
- [First run](#first-run)
- [Android app](#android-app)
- [Local development](#local-development)
- [Configuration reference](#configuration-reference)
- [Security](#security)
- [Limitations](#limitations)
- [Contributing](#contributing)

## How it works

```
 Browser (React PWA)                    Cloudflare Worker                 Telegram
 ┌──────────────────────┐   ciphertext  ┌──────────────────────┐  Bot API ┌───────────────┐
 │ master password      │──────────────▶│ checks your token    │─────────▶│ private       │
 │  └─ Argon2id ─▶ keys │   + opaque    │ proxies encrypted    │          │ channel holds │
 │ encrypts files in    │   metadata    │ parts, never sees    │◀─────────│ encrypted     │
 │ 1 MiB chunks         │◀──────────────│ a key or a file name │          │ parts         │
 └──────────────────────┘               │          │           │          └───────────────┘
                                        │          ▼           │
                                        │   D1: encrypted      │
                                        │   folders and files  │
                                        └──────────────────────┘
```

1. You pick a **master password**. The browser stretches it with Argon2id into keys. The password
   and keys never leave your device.
2. Each file gets its own random key. The file is cut into 1 MiB chunks and each chunk is encrypted
   and authenticated with AES-256-GCM, so tampering or truncation is detected.
3. Encrypted chunks are grouped into parts of at most ~19 MB and sent through the Worker to your
   private Telegram channel by your bot. The bot token exists only as a Worker secret.
4. File names, folders, sizes and dates are encrypted too and saved in D1. The Worker only sees
   random identifiers and ciphertext.
5. To open a file the browser downloads the parts, verifies and decrypts them, and shows the result
   from memory. Decrypted data is never written to a server.

A **recovery key** is created at setup. It is the only way back in if you forget the master
password. Lose both and the data cannot be recovered by anyone, by design.

More detail, including the file format and key hierarchy, is in [docs/architecture.md](docs/architecture.md).

## Deploy your own

You need a free [Cloudflare account](https://dash.cloudflare.com/sign-up) and a Telegram account.
Total time: about 10 minutes.

### 1. Create the Telegram bot and channel

1. In Telegram, open [@BotFather](https://t.me/BotFather), send `/newbot`, follow the prompts and
   copy the **bot token** (looks like `123456789:AA...`). Treat it like a password.
2. Create a new **private channel** (not a group). Name it anything, for example "My Vault".
3. Open the channel's settings, go to **Administrators**, and add your bot with the permissions
   **Post messages** and **Delete messages**.
4. Find the channel id. Open the channel in [Telegram Web](https://web.telegram.org); the number in
   the address bar after `#` is the id, and for a channel it starts with `-100`. (Alternatively
   forward a channel message to a bot such as @RawDataBot and read `forward_from_chat.id`.)

### 2. Deploy to Cloudflare

#### Option A: one-click button

1. Click **Deploy to Cloudflare** at the top of this page and sign in.
2. Cloudflare copies the repository into your own GitHub or GitLab account, creates the D1 database
   for you and asks for three values:

   | Field          | Value                                                                               |
   | -------------- | ----------------------------------------------------------------------------------- |
   | `SETUP_SECRET` | A random string of 16+ characters, for example the output of `openssl rand -hex 24` |
   | `TG_BOT_TOKEN` | The bot token from step 1                                                           |
   | `TG_CHAT_ID`   | The channel id from step 1 (starts with `-100`)                                     |

3. Click **Deploy**. The build runs `pnpm build`, applies the database migrations and publishes the
   Worker. Your site is at the `*.workers.dev` address Cloudflare shows (you can attach your own
   domain later in the dashboard).

Save `SETUP_SECRET` in your password manager. You need it once, during setup.

#### Option B: from the command line

```bash
git clone https://github.com/jafar-iringallur/tele-vault.git
cd tele-vault
pnpm install                      # Node 20+ and pnpm are required
npx wrangler login

npx wrangler secret put SETUP_SECRET
npx wrangler secret put TG_BOT_TOKEN
npx wrangler secret put TG_CHAT_ID

pnpm deploy                       # builds, deploys and applies the database migrations
```

The first deploy creates the D1 database automatically. To update later, pull the new code and run
`pnpm deploy` again; migrations are applied safely and only once.

### 3. Open your site

Go to your Worker URL (for example `https://televault.<your-subdomain>.workers.dev`) and follow
[First run](#first-run).

## First run

The setup wizard has three short steps:

1. **Check bot.** Enter your `SETUP_SECRET`. TeleVault verifies the token, the channel and the bot's
   permissions and tells you exactly what to fix if something is missing.
2. **Master password.** Choose a long, unique password. This encrypts everything.
3. **Recovery key.** Download it (or copy it), store it somewhere safe and offline, and tick the
   box to continue.

After that, use the same URL on any device and sign in with the master password. On a phone,
TeleVault offers to install itself as an app the first time (on iPhone it shows the Share → Add to
Home Screen steps); you can also do it later from Settings.

**Staying unlocked.** The unlock screen has a "Keep me unlocked on this device" option (on by
default). It lets a page refresh or reopening the app skip the password for up to 7 days of
inactivity. Only the non-extractable master key handle is kept in the browser, and Lock, switching
the option off or expiry deletes it. Turn it off on shared computers, then the vault locks after 15
minutes of inactivity and on every refresh.

Only one vault can exist per deployment. Once created, the setup endpoints refuse further requests.

## Android app

A signed APK is attached to every [release](https://github.com/jafar-iringallur/tele-vault/releases/latest)
(`TeleVault.apk`). It is the same web app in a native shell, with camera backup and a share target
added. On first start it asks for the address of your deployment. Build instructions are in
[apps/android](apps/android/README.md).

## Local development

Requirements: Node 20+ and [pnpm](https://pnpm.io/installation).

```bash
pnpm install
cp .dev.vars.example .dev.vars     # fill in SETUP_SECRET, TG_BOT_TOKEN, TG_CHAT_ID
pnpm db:migrate:local              # create the local D1 database
pnpm dev                           # API on :8787, web app on http://localhost:5173
```

The Vite dev server proxies `/v1` and `/health` to the local Worker, so everything is same-origin
just like in production.

Useful commands:

| Command           | What it does                                                |
| ----------------- | ----------------------------------------------------------- |
| `pnpm check`      | Lint, type-check and run all tests                          |
| `pnpm format`     | Format everything with Prettier                             |
| `pnpm build`      | Build the web app into `apps/web/dist`                      |
| `pnpm preview`    | Build and serve the whole thing (app + API) like production |
| `pnpm audit:deps` | Check production dependencies for known vulnerabilities     |

Project layout:

```
apps/web/           React PWA (all cryptography runs here)
workers/api/        Cloudflare Worker: auth, D1 metadata API, Telegram proxy
packages/shared/    File format, crypto primitives and schemas used by both
wrangler.toml       One Worker: static assets + API + D1 binding
```

An optional test against real Telegram lives in `workers/api/src/tg.live.test.ts` (see its header).

## Configuration reference

| Name             | Kind   | Required | Purpose                                                                         |
| ---------------- | ------ | -------- | ------------------------------------------------------------------------------- |
| `SETUP_SECRET`   | secret | yes      | 16+ characters. Proves you own the deployment when creating the vault           |
| `TG_BOT_TOKEN`   | secret | yes      | Bot token from @BotFather. Only ever used by the Worker                         |
| `TG_CHAT_ID`     | secret | yes      | Private channel id (`-100...`)                                                  |
| `ALLOWED_ORIGIN` | var    | no       | Only if the web app is hosted on a different origin than the Worker (see below) |
| `VITE_API_URL`   | build  | no       | Same case: base URL of the API, set when building the web app                   |

By default there is no cross-origin access at all: the app and the API share one origin. Splitting
them (for example the app on Cloudflare Pages) is possible by setting both optional values, but
not recommended.

## Security

- All encryption and decryption happens in the browser. The server stores ciphertext only.
- Keys are derived with Argon2id; files use per-file keys with AES-256-GCM and authenticated
  chunk ordering. See [docs/architecture.md](docs/architecture.md).
- The API requires a token derived from your password; the server stores only its SHA-256 and
  compares in constant time. Failed attempts are rate limited per IP.
- The setup endpoints are protected by `SETUP_SECRET` (constant-time compare, rate limited, refused
  entirely if the secret is missing or shorter than 16 characters) and stop working once a vault exists.
- The bot token never reaches the browser, and error messages are scrubbed of it.
- The app ships a strict Content-Security-Policy, `nosniff`, no-referrer and frame denial.
- No analytics, no third-party requests, no external fonts.

Telegram can see that a channel holds opaque blobs of a certain size, and Cloudflare can see
request timing. Neither can read content or names. Report vulnerabilities privately as described
in [SECURITY.md](SECURITY.md).

## Limitations

- **Telegram is not a backup service.** It could remove the channel or bot at any time. Keep
  another copy of anything important, and keep your recovery key safe.
- Bot API limits: files are stored in parts of ~19 MB, so very large files mean many messages and
  slow, rate-limited uploads (Telegram allows roughly 20 messages a minute to one chat). TeleVault
  is built for photos and documents first.
- Downloads and previews are buffered in memory in the browser, which limits practical file size
  on phones.
- One vault (one user) per deployment. Share links give read access to chosen files, not a second login.
- Face recognition runs in the browser and downloads its models on first use, so it is
  off until you turn it on in Settings, and it scans only on Wi-Fi.
- Workers free plan: 100,000 requests per day. Normal personal use is far below that.

## Contributing

Issues and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first. Notable changes are listed in the [changelog](CHANGELOG.md).

## License

[GNU AGPL-3.0](LICENSE). Versions up to v1.0.3 were released under the MIT licence and stay available under it.

If you run a modified TeleVault for other people, the AGPL requires you to offer them your source. Face recognition is based on the method and code of [Ente Photos](https://github.com/ente-io/ente) (AGPL-3.0); see [NOTICE](NOTICE).
