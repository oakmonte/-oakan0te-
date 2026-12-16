# Codex brief: finish the Oakmonte Android and iOS apps

Paste everything below the line into Codex as the task.

---

You're picking up Oakmonte's Android and iOS apps. The work isn't starting from zero: both apps
are already built as Capacitor 8 shells around the live site https://oakmonte.store, and that code
is merged into the `sellers-only` branch. Your job is to **finish and ship** what's there, not to
rebuild it.

**Read first, in this order:** `AGENTS.md`, `CLAUDE.md`, `native/README.md`, `ios/README.md`,
`native/PLAY-STORE.md`, `ios/APP-STORE.md`. AGENTS.md has the rules that protect production; follow
them exactly. Above all, `sellers-only` is the live site with real payments. Never push to it,
`sellers-only-test` or `main`. Work on `codex/<topic>` branches and open small PRs into
`sellers-only-test`.

**Step 1: a status report before any code.** Go through the "Remaining blockers" table in
`ios/README.md`, "7. Gaps to close before submitting" in `ios/APP-STORE.md`, and "3. Blockers found
in the code" in `native/PLAY-STORE.md`. For each item, check the current code and say one of:
**done** (point to the code), **still open** (what's missing and the files), or **needs Diadem**
(an account, a key, a console setting, a phone). Several were fixed after the docs were written.
Put the report in a PR that also updates those three docs to match. Stop there and wait for review.

**Step 2: fix the still-open code items, one PR each, smallest first.** The likely ones, which you
should confirm in step 1:

- account deletion: detach orders instead of failing, revoke Sign in with Apple tokens, and clean
  up or document leftover media
- a "Report" option on feed videos, products and storefronts, plus a staff screen listing reports
- privacy policy: list the missing processors (`native/PLAY-STORE.md` §2.4)
- a Support URL page

Each PR needs passing `bun run typecheck`, `bun run lint`, `bun run test` and `bun run build`. Keep
the website's behaviour unchanged unless the item is about the website. Native-only code goes behind
`isNativeApp()`.

**Don't:**

- rebuild or re-scaffold `android/` or `ios/`
- swap Capacitor for anything else, or suggest React Native
- add hosts to `server.allowNavigation`
- commit any key or keystore
- apply database migrations (write them, and say in the PR that they need applying)
- change `appId` `store.oakmonte.app`

**Anything that needs Diadem:** Apple Account Holder access, the APNs .p8, App Store Connect API
keys, the Firebase project, Play Console, testers, Vercel or GitHub secrets. List these as a short
checklist with the exact console path for each. Don't work around them.

When unsure whether something is already done, check the code and git log
(`git log --oneline -- android ios native capacitor.config.ts src/lib/native`) before writing
anything new.
