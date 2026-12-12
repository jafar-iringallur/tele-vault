# Security policy

TeleVault handles encrypted personal files, so security reports are taken seriously.

## Reporting a vulnerability

Please **do not open a public issue**. Use GitHub's private reporting instead:
[Report a vulnerability](https://github.com/jafar-iringallur/tele-vault/security/advisories/new).

Include what you found, steps to reproduce and the impact. You can expect an acknowledgement
within a few days. Please give us reasonable time to fix the issue before disclosing it.

## Scope

In scope: the cryptographic design and file format, authentication and setup endpoints, the
Telegram proxy, metadata handling, the web app (XSS, CSP, storage of secrets), and the default
deployment configuration.

Out of scope: loss of access caused by a lost master password or recovery key (by design),
Telegram or Cloudflare platform issues, and attacks that require control of the user's device or
browser.

## Operating your own instance

- Keep `SETUP_SECRET`, `TG_BOT_TOKEN` and `TG_CHAT_ID` secret. Never commit them (`.dev.vars` is
  git-ignored). If the bot token leaks, revoke it with @BotFather (`/revoke`) and set the new one.
- Use a long, unique master password and store the recovery key offline.
- Watch the repository's Dependabot alerts and update regularly.
