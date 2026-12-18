# CLAUDE.md

Oakmonte — content-driven fashion marketplace. TanStack Start (React 19, file-based routing),
Tailwind v4, deployed to Vercel. Mobile-first **webapp** — the web app is the product; never
suggest React Native.

## Native apps (Capacitor, since 2026-12-01)

The Android/iOS apps (`store.oakmonte.app`) are a Capacitor 8 shell that loads the live site
(`capacitor.config.ts`), so web changes reach the apps with each Vercel deploy. Native APIs run
only behind `isNativeApp()` (`src/lib/native/platform.ts`), from modules imported dynamically, and
the website must behave exactly as before. Android code is in `android/`, iOS in `ios/`; build steps
and gotchas in `native/README.md`. Don't add hosts to `server.allowNavigation` (it grants them the
native bridge; see `OakmonteWebViewClient.java`). Push tokens live in `push_devices` (service role
only); senders are `src/lib/push.server.ts` (FCM) and `push-apns.server.ts`.

Don't rewrite pushed history (force push / rebase / amend / squash) — the remote is shared.

## Pivot: sellers-only (2026-10-09)

The full social platform was too much to market. Oakmonte is becoming a store builder
(Shopify/Bumpa/Labeld territory) with one distinction: each seller's site has a **video feed**
buyers scroll endlessly, with the linked products on every video. Camera, editors, themes and
checkout all carry over. Smart size chart ships as a beta selling point.

Three versions:

1. **`oakmonte-master-piece`** (branch; tag `master-piece-2026-10-09`) — the full platform, kept
   safe. Low priority. Finished lane work (discounts, insights, activity — not offline videos)
   is merged in there too.
2. **`sellers-only`** = **Vercel production** (since 2026-10-17), buying open (the launch locks
   were removed 2026-10-24). Checkout refuses politely until `PAYSTACK_SECRET_KEY` and
   `SHIPBUBBLE_API_KEY` are set. **`sellers-only-test`** is the same code with Paystack test /
   Shipbubble sandbox keys at `oakmonte-git-sellers-only-test-sudo-50b8.vercel.app`.
3. **`main` / `sellers-only-locked`**: the older locked code, now only previews.

**Branch flow: main -> sellers-only, never back.** `main` and `sellers-only-locked` stay
identical. `sellers-only` gets every main change (merge `origin/main` into it often) **plus**
its own work (payouts, unlocked buying, desktop themes).

**Test first, then ship (Diadem, 2026-12-16; the site is live).** Push new work to the test twin
only: `git push origin HEAD:sellers-only-test`. Diadem checks it on a phone at the test URL; only
after an explicit "ship it" does the same commit go live: `git push origin HEAD:sellers-only` (a
fast-forward of what was tested, never a different commit). If live has moved on meanwhile,
merge `origin/sellers-only` in, push that to test, and get it checked again. Docs-only commits may
go to both at once. Never push it to main. Something meant for both goes to main first, then merges into
sellers-only. If main ever reverts something sellers-only keeps, revert the revert on
sellers-only after merging.

**Parked features** (built, hidden to keep things simple) are listed in `PARKED.md` -- add to it
whenever you park something. Most are switches in `src/lib/features.ts`:
Wardrobe/Gallery (`WARDROBE_ENABLED`) is off. Park the next one there too, as a switch, not by
deleting or commenting out code.

The social side is removed **bit by bit, as Diadem walks through it** — don't strip features
ahead of that. Half-built lanes are WIP on `feature/lane-{discounts,insights,activity,offline}`.

All three started from `oakmonte-master-piece`, so checkout, orders and cart are in each.

## Multiple agents share this repo

A shared checkout is the cause of most merge/push trouble here. Give each agent its own worktree:

```
git worktree add "../oakmonte-<who>" -b <their-branch>
cmd //c mklink //J node_modules "..\..\Oakmonte\node_modules"   # Windows; no admin needed
git config core.hooksPath .githooks   # enable the pre-push hook — once per worktree, not automatic
```

The pre-push hook refuses unresolved conflict markers and runs `tsc --noEmit`. Fix the check
rather than `--no-verify` around it. Merge `main` into long-lived branches often; land feature
branches quickly — a clean `git merge` isn't evidence two changes are compatible (see the export
crash in the `media-export-pipeline` skill).

## Deployment (Vercel)

`vercel.json` is the whole config. **A local `bun run build` writes Cloudflare artifacts
(`wrangler.json`, `.wrangler/`) — expected, not a bug.** Nitro's preset comes from the
environment; Vercel sets `VERCEL=1` and gets `.vercel/output/` instead. Don't pin the preset to
"fix" this — it would break local builds for nothing. `@lovable.dev/vite-tanstack-config` still
builds the app despite the move off Lovable (see `bunfig.toml`, `vite.config.ts`); removing it is
a real migration, not a cleanup.

**Import media by path, never through a `*.asset.json` sidecar.** Those are dead pointers into a
Lovable-era host we no longer control — the JSON imports fine and typechecks fine while the image
404s in production, invisibly, because nothing about the sidecar itself is wrong.

## Commands

Bun, not npm (`package-lock.json` is stale).

- `bun run dev` · `bun run build` · `bun run typecheck` (`tsc --noEmit`) · `bun run lint` ·
  `bun run test` — the last one is `bun test src`, not bare `bun test` (Bun's runner also globs the
  Playwright specs in `e2e/` and fails trying to run them).
- Format only what you changed: `bunx prettier --write <files>`. `bun run format` is repo-wide and
  will rewrite generated files and anything else Prettier can reach.
- **None of typecheck/lint/test catch a missing asset import** — `vite/client` types
  `import x from "./y.png"` as `any`. Run `bun run build` after adding, moving or deleting any file
  under `src/` that something imports by path.
- `bun run e2e` (Playwright — iPhone 13 WebKit + Pixel 7 Chromium only, no desktop project) catches
  layout, routing, and a route that throws while rendering. It can't reach anything iOS-specific:
  standalone storage, Add to Home Screen, camera-permission persistence, passkeys. See
  `e2e/README.md` for the full list.
- Prefer `expect(...)` / `get_page_text` over screenshots in tests and browser tools — a screenshot
  costs tokens and a judgement call for what a one-line assertion already answers.
- A `Stop` hook re-typechecks on `.ts`/`.tsx` changes. `.claude/hooks/` blocks reads of secret files
  and hand-edits to generated `types.ts` files.

## Two Supabase clients — do not conflate

- `src/integrations/supabase/*` + `src/lib/integrations/supabase/*` — Lovable-generated. **Not dead
  code**: `src/start.ts` still attaches auth middleware from the `lib/` copy. Don't edit, don't
  delete without tracing that first, don't import from for new work.
- `src/lib/integrations/my-supabase/*` — the real one. Everything else uses this.

Full client/RLS/secrets detail is in the `supabase-data-access` skill.

## Routing

Read `src/routes/README.md` before adding routes. `routeTree.gen.ts` is generated — never hand-edit.
A trailing underscore before the dot (`store.products_.new.tsx`) opts that segment out of the
parent layout.

## Don't simplify these

- **SSR error handling is three layers on purpose.** h3 can swallow a thrown error into a generic
  `{"unhandled":true}` 500 that a plain try/catch never sees. `error-capture.ts`, `server.ts`, and
  `start.ts`/`__root.tsx` each cover a different failure mode — collapsing them loses coverage.
- **Camera-to-edit handoff is an in-memory module variable** (`capture-handoff.ts`), not
  session/localStorage. See the `media-export-pipeline` skill for why.
- **Overlay history (`use-overlay-history.ts`) orders its own history steps.** Every sheet,
  `PageSheet` and drawer pushes a history entry so the back gesture closes it; a button close takes it
  off with a step that lands **asynchronously**. If another overlay pushes before that step lands (one
  sheet replacing another in the same render), browsers disagree on the result -- iOS Safari pops one
  entry too many, and the next close leaves the page ("bounced back to the product page / products
  list"). The hook makes an overlay opening during a pending step wait for it (`settling`), and sums
  same-render closes into one `go(-n)`. Don't remove that, don't hand-roll `pushState`/`popstate` for
  an overlay, and for multi-step flows prefer stacking the next step over the previous one (see
  `VariantMatrixBuilder`) to swapping them.
- **`categories.ts`**: on a `CategoryNode`, omitting `children` means true leaf; `children: []`
  means "has children, not filled in yet." Not interchangeable.

## Conventions

- `src/components/ui/` (shadcn output) is editable app code, not vendored.
- `bunfig.toml`'s 24h `minimumReleaseAge` supply-chain guard excludes only `@lovable.dev/*` — ask
  before adding more.
- LF everywhere; keep `core.autocrlf=false` on Windows.
- Every `<video>` needs `playsInline muted disablePictureInPicture disableRemotePlayback`, never
  `controls` — each removes a piece of browser chrome that would otherwise paint over full-bleed
  media. `muted` also makes autoplay work. `media-session.ts` shapes the OS-level now-playing card
  that playing audio triggers (Control Centre, notification shade); nothing in-page can touch that.
- PWA install: `manifest.webmanifest` + the `apple-mobile-web-app-*` meta tags in `__root.tsx` — iOS
  reads only the meta tags, so both halves are load-bearing. A standalone install gets its own
  storage jar (signed out on first launch — expected) and its own camera-permission grant (persists
  across launches, unlike a page load in Safari, which re-asks every time).
- **Seller dashboard (`/store/*`) follows the phone's light/dark scheme; the rest of the app is
  fixed.** Color it with the `--sd-*` tokens, never `dark:` (bound to a `.dark` class nothing adds)
  or hardcoded grays/`bg-white`. The surface is decided once by `src/lib/surface.ts`; don't set page
  background from an effect, and don't declare the dashboard's `theme-color` in a route's `head()`
  (TanStack dedupes meta by `name` alone, collapsing a light/dark pair into whichever is declared
  last). `isHeldLight()` in `surface.ts` force-lights the couple of screens still rendering
  unconverted product-form markup as their whole page — delete an entry once that screen's on
  tokens; don't add one just because a sheet or one inline piece inside an otherwise-dark page
  renders light, that's an accepted tradeoff, not a bug. The exception is `/store/theme`, which is
  held light **permanently, by product decision** (its cards are real storefront colours, and the
  dark ones vanish on a dark page). Don't delete it along with the product-form entries.

## Performance

Mobile-first, often on slow networks.

- Only core fonts load in `__root.tsx`; anything bigger (the 66-family theme picker) loads on
  demand, split across several requests rather than one over-long URL.
- Preload the LCP image via the route's `head().links`; lazy-load everything below the fold.
- Heavy editors (studio, camera, after-shot, mediabunny) must stay inside their own route
  chunks — verify with a production build that they don't leak into a shared chunk.
- Prefetch the next step in a wizard with `router.preloadRoute(...)` after mount.
- Measure with a real build and the Network tab. A change that only feels faster isn't done.

## Pre-launch state

Short form here, full detail in `POSTPONED.md` — keep the two in step. RLS is **on** for the
store and catalogue tables (`20261009120000_store_catalogue_rls.sql`, applied 2026-10-09): reads
public, writes owner-only via the `owns_*` helpers, and `stores`' private columns (contact,
pickup address, Shopify/Bumpa) have no SELECT grant for anon/authenticated — **the browser must
never select them**; read them server-side. A new store-scoped table needs RLS + policies in its
own migration; check `mcp__supabase__get_advisors` after any DDL. Anonymous sign-ins are on:
anonymous accounts get the `authenticated` role, so any write policy a buyer-side feature adds
must exclude them (`auth.jwt() ->> 'is_anonymous'`) where they shouldn't act (offers, stores).
The direct-messages and read-receipts migrations are applied; follow-up (a two-account tick
check) is in POSTPONED §1.4.
Third-party tokens (Shopify, Bumpa, Instagram) are encrypted at the app layer with `encryptField`;
never write those columns without it. **Message bodies and payout account numbers are deliberately
stored as plain text** (Diadem, 2026-11-01: staff need to read them) -- don't re-add encryption to
them, and never apply `20260930130000_require_encrypted_columns.sql` (see POSTPONED §1.5). They stay
protected by RLS and server-only routes: never read message bodies or payout numbers from the browser.
