# Agents

Project instructions live in `CLAUDE.md` (root, plus `src/components/product-form/CLAUDE.md` and
`src/components/camera/CLAUDE.md`). Task skills live in `.claude/skills/`. Read those -- they apply
to every agent, Claude or not. This file adds what an agent new to the repo (Codex) needs first.

## Rules that protect production

- **`sellers-only` is the live site, oakmonte.store, with real money moving through it.**
  Never push to `sellers-only`, `sellers-only-test` or `main` yourself. Work on your own branch
  (`codex/<topic>`) and open a pull request into `sellers-only-test`. A human merges.
- Never rewrite pushed history (force push, rebase, amend, squash) -- the remote is shared with
  other agents.
- Never commit secrets: `.env*`, keystores (`*.jks`, `*.keystore`), `.p8` keys, service-account
  JSON, App Store Connect / APNs / FCM credentials. They go in Vercel env vars or GitHub Actions
  secrets, set by Diadem. Don't ask for them in chat and don't print them in logs.
- Don't edit generated files: `src/routeTree.gen.ts`, `src/**/types.ts` (Supabase types),
  `ios/App/CapApp-SPM/Package.swift` (regenerate with `bunx cap sync ios`).
- Database changes are SQL migrations in `supabase/migrations/`, never applied by you: say in the
  PR that one needs applying.
- The website must behave exactly as before. Native-only code runs behind `isNativeApp()`
  (`src/lib/native/platform.ts`) and is loaded with dynamic `import()`.

## Commands (Bun, not npm)

`bun install` · `bun run typecheck` · `bun run lint` · `bun run test` (= `bun test src`, never bare
`bun test`) · `bun run build`. All four must pass before a PR; CI runs the same on every PR into
`sellers-only` / `sellers-only-test`. Format only files you changed: `bunx prettier --write <files>`.

## The native apps (Android + iOS)

Capacitor 8 shells around the live site (`capacitor.config.ts`, app id `store.oakmonte.app`, which
is permanent). Web changes reach the apps with each deploy; anything under `android/`, `ios/`,
`capacitor.config.ts` or a Capacitor plugin needs a native rebuild.

- Android: `android/`, guide `native/README.md`, Play launch plan `native/PLAY-STORE.md`.
- iOS: `ios/`, guide `ios/README.md`, App Store plan `ios/APP-STORE.md`. No Mac: GitHub's macOS
  runners build it (`.github/workflows/ios.yml` -- simulator job on every native change,
  TestFlight job once the App Store Connect secrets exist).
- Don't add hosts to `server.allowNavigation` (it hands them the native bridge; Paystack stays in
  the app through `OakmonteWebViewClient` instead).
- Push: devices in `push_devices` (service role only); senders `src/lib/push.server.ts` (FCM) and
  `src/lib/push-apns.server.ts` / `apns.server.ts` (APNs).

The "blockers" / "gaps" tables in those docs were written 2026-12-03/04 and some items have been
fixed since (for example `isStandalone()` now treats the native app as installed, the Terms were
rewritten 2026-12-12, account deletion now checks open orders). **Check each item against the code
before working on it, and update the doc when you find it's already done.**
