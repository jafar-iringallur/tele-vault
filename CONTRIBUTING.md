# Contributing

Thanks for helping! TeleVault is a small TypeScript monorepo managed with pnpm.

## Setup

```bash
pnpm install
cp .dev.vars.example .dev.vars   # only needed to run the app, not the tests
pnpm check                       # lint + typecheck + tests, must pass
```

See the README for running the app locally.

## Guidelines

- **Never commit secrets.** `.dev.vars` and `.env*` are git-ignored; do not paste real tokens into
  issues, tests or screenshots. Tests use fake tokens and a fake Telegram.
- **Zero knowledge is the core rule.** Keys, passwords and plaintext must never be sent to the
  Worker or logged. Changes touching `packages/shared/src/crypto` or the file format need tests, and
  a format change needs a version bump (see `docs/architecture.md`).
- Keep the code strict TypeScript with no `any`. Named constants live in
  `packages/shared/src/constants.ts`.
- Run `pnpm format` before committing. CI runs `format:check`, lint, typecheck, tests and a build.
- Prefer small, focused pull requests with a clear description and tests for behaviour changes.
- Record non-obvious design choices in `docs/decisions.md`.

## Reporting bugs and security issues

Open an issue for bugs. For vulnerabilities, follow [SECURITY.md](SECURITY.md) instead.
