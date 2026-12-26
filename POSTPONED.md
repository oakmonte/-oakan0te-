# Postponed

What's deliberately deferred, plus what turned out to be deferred by accident. Not a bug
tracker — a punchlist for what stops a launch. Shipped work isn't listed here; it's in git
history. Only kept here when there's still an open action, or a decision someone could
otherwise "fix" back into a mistake.

Legend: **[BLOCKS LAUNCH]** · **[NEEDS A DECISION]** — schema or money, not mine to pick ·
**[SMALL]** — an afternoon · **[BY DESIGN]** — don't "fix" this later.

---

## 1. Blocks launch

### 1.1 RLS on the store/catalogue tables · applied 2026-10-09

`supabase/migrations/20261009120000_store_catalogue_rls.sql`, run by Diadem in the SQL editor
(so it is not in `supabase_migrations` — don't re-run it from the CLI expecting a no-op without
checking; the `create policy` statements aren't idempotent). The earlier drafted migration was
never committed and is lost; this one was written fresh against the 2026-10-09 schema.

- Reads stay public on everything the storefront shows; `store_locations` is owner-only.
- Writes are owner-only through `owns_store/product/variant/option/collection/tag/location`
  (SECURITY DEFINER, empty search_path). Server routes and the import worker use the service
  role and are unaffected.
- `stores` is public row-wise, but SELECT is granted only on its public columns. The private
  ones (`business_email`, `business_phone`, `pickup_*`, `shopify_*`, `bumpa_store_id`) are
  server-only: the browser may write `business_email` but must never select it, and a
  `select("*")` on `stores` from the browser now fails.
- Anonymous accounts can't insert a store.

Still open: the advisor's `security_definer_view` errors on `public_profiles`/`profile_stats`
(by design, they're the public-column views) and the `is_email_registered` /
`is_username_available` RPCs callable signed-out (needed by sign-up).

### 1.2 Supabase dashboard settings with no API

Have to be clicked by hand — Auth → Policies / Rate Limits:

- Leaked password protection (HaveIBeenPwned) — currently off.
- Minimum length + character classes, matching `MIN_PASSWORD_LENGTH` in `password-policy.ts`.
  Until set, that policy is a client-side courtesy only — anyone can POST straight to the
  auth endpoint with `abc`.
- Rate limits on the token/OTP endpoints — nothing currently slows down guessing.

### 1.3 Payments: built, waiting on live keys

Checkout charges through Paystack; **Oakmonte holds the money until delivery is confirmed**,
then pays the seller's share (items less 4.5%) by Paystack transfer (`lib/payouts.server.ts`,
ledger in `payout_ledger`, the row id is the transfer reference). Bank accounts are checked
with Paystack on save (`api.store.payout.ts`: name filled in, status "verified"). Before going
live: enable Transfers on the Paystack account, turn off OTP for API transfers, keep a balance
to pay from, and point the Paystack webhook at `/api/paystack/webhook` (it also receives the
transfer results, refund results and bank disputes). The seller is paid once
(`lib/delivery-release.server.ts`): the buyer's 6-digit code is entered on `/rider` or on the
seller's order page, the buyer taps "I've received it", 48 quiet hours pass after Shipbubble's
"completed", or 7 quiet days pass after **Shipbubble** reports the pickup (daily cron,
`api.cron.release-payouts`). "It's on its way" and the pickup PIN never start a clock: an order the
seller carries that nobody confirms in 7 days goes to `/staff/disputes` ("Sent, never confirmed").
Before any payout Paystack is asked whether the buyer's money is really there
(`lib/payment-proof.server.ts`), since the test site shares the database. A changed bank account
waits 48 hours (`lib/payout-hold.ts`). Delivered orders with no payout row are retried daily and
listed as "Delivered, not paid"; buyers still owed money are under "Refunds to send"
(`loadOwedRefunds`). All of it is tested in `lib/escrow.server.test.ts`. Buyers and
sellers hear about each step by push, support message and email (`lib/notices.server.ts`); the
emails wait on a key (1.8), and until then a guest is told nothing. Failed transfers stay "owed" with a note; `/staff/disputes` lists them
under "Payouts owed" with a Retry (admin only) that asks Paystack about every earlier attempt
first and sends a new one only under a reference Paystack hasn't seen (`payout-<id>-r<n>`,
`lib/disputes.ts`). A buyer's problem report (`api.orders.$orderId.problem`) records a `disputed`
order event, pushes the seller, and -- for a buyer with an account -- posts into the support
inbox; the payout waits until the buyer taps "It's sorted, pay the seller" or staff settle it in
`/staff/disputes` (guests' reports included): **Release** pays the seller, **Refund** cancels the
order and refunds the buyer through `refundOrderPayment` (no restock: the buyer has the goods).
Both are compare-and-set on the order's status with no payout row, and `payOutOrder`
re-checks that after writing its ledger row, so nothing pays twice or pays a refunded order
(`lib/disputes.server.ts`, `lib/payouts.server.ts`). The buyer hears when staff refund
them. Not built: nothing tells the seller that staff settled it, and the seller's order page says "No reason was recorded"
for a staff refund (it shows `decline_reason`, which a refund leaves empty). One seller ledger row
per order is enforced by a unique index (`20261209090000_one_seller_payout_per_order.sql`).

### 1.4 Direct messages · applied, follow-ups open

`/messages` is built against the direct-messages migrations (conversations, messages, reactions,
blocks, reports, private `chat-media` bucket — RLS on every table from the start), **applied**
(`add_direct_messages` / `harden_direct_messages` are in the database's migration history).
Types regenerated 2026-12-08; `src/lib/chat/db.ts` now builds its rows on them. Typing indicators ride public broadcast channels keyed by user id — fine
for launch, move to private Realtime channels later.

Read receipts: `20260929120000_read_receipts_setting.sql` was **applied 2026-10-02 by pasting
it into the Supabase SQL editor**, so it is not in the migration history table — a later
`supabase db push` may try to re-run it and fail on "already exists"; mark it applied
(`supabase migration repair`) first. Verified afterwards: 3 new tables, 11 backfilled rows each
(= `conversation_members`), the old cross-member SELECT policy gone, 4 triggers, both tables in
realtime. Types regenerated 2026-12-08. Still to do: check on two accounts that ticks and "online" still
update live (they now ride `conversation_read_receipts` / `conversation_presence`) and that with
receipts off neither side turns blue. Contract later: drop
`conversation_members.last_delivered_at` / `last_active_at` once no deployed client predates the
migration.

### 1.5 Encryption · tokens only (decided 2026-11-01)

Shopify/Bumpa/Instagram tokens are encrypted by the app before they're written
(`src/lib/field-encryption.server.ts`, AES-256-GCM, key in `DATA_ENCRYPTION_KEY`, which is set in
Vercel). **Message bodies and payout account numbers are not**, on purpose: encryption for them was
removed in `2c40866a` (2026-10-04), and Diadem confirmed on 2026-11-01 that staff need to read them.
They're protected by RLS and server-only routes instead.

- **Never apply `20260930130000_require_encrypted_columns.sql`.** It requires ciphertext in
  `messages`, `support_messages` and `store_payout_accounts`, so every new message and bank
  account save would fail.
- Don't run `scripts/encrypt-existing-secrets.ts --write` over those tables either.
- A few old message rows are still ciphertext from before the removal; `decryptField` reads both,
  so keep using it wherever bodies are read.
- Rotation (tokens): new key in `DATA_ENCRYPTION_KEY`, old one in `DATA_ENCRYPTION_KEYS_OLD`
  (comma-separated). Lose the key and the encrypted tokens are gone for good.

---

### 1.6 Instagram replies and posts in the feed · built 2026-12-23, waiting on Meta

A comment asking the price on a seller's Instagram post gets the product's link in their DMs
(`src/lib/instagram-replies.ts`, `.server.ts`; seller page `/store/instagram`; answered by
`/api/instagram/webhook`). The same page brings a seller's Instagram posts into their store's feed
(`src/lib/instagram-feed.server.ts`): our own server copies them, not the import worker, and no
table is needed because a feed post's id comes from the Instagram post's. Instagram never hands
over a video that uses music from its library, even to its owner. Hidden from the menu by `INSTAGRAM_REPLIES_ENABLED` in
`src/lib/features.ts`. To open it to sellers:

1. Apply `20261223200000_instagram_auto_replies.sql`, regenerate the types, and drop the untyped
   `db` in `instagram-replies.server.ts`.
2. In the Meta app: the unified-login configuration needs `instagram_basic`,
   `instagram_manage_comments` and `instagram_manage_messages`; the webhook needs the `comments`
   field ticked (callback `https://oakmonte.store/api/instagram/webhook`, already verified).
3. Test on live with the tester account: Meta only calls the live address, and until approval it
   only sends comments from people with a role on the app.
4. App Review (Advanced Access) for those three permissions, plus business verification.
5. Flip the switch.

Reading posts needs `instagram_basic` and, on this kind of login, `pages_read_engagement`: tick
both on the configuration and ask for both in the review.

### 1.7 Shopify connect · renewing keys built 2026-12-24, never tried on a real store

Shopify's keys last an hour (`expiring=1`) and are renewed right before each import
(`src/lib/shopify-connection.server.ts`), so the import worker needs no change. From 2027-01-01
Shopify blocks new installs of public apps that still ask for permanent keys, which is what the
code before this did.

1. Done: `20261224120000_shopify_refresh_token.sql` applied 2026-12-24, types regenerated.
2. In Shopify's dashboard: is the app public or custom, and does it ask for `read_products` and
   `read_inventory`? A public app needs Shopify's review before any seller can install it.
3. Connect a free Shopify test store, import, wait over an hour, import again.

### 1.8 Emails · built 2026-12-25, waiting on a Resend key

`src/lib/email.server.ts` sends through Resend; the words are in `notices.server.ts`. Buyers get a
receipt with their order link, and hear when it's sent, delivered, cancelled or refunded. Sellers
hear about a new order, one they haven't sent (days 2 and 4), a cancelled courier, a changed bank
account, and a store they left half set up (days 1 and 4, `setup-reminders.ts`). Checkout's email
box says "for order updates", so **turn this on before it goes live**:

1. Make a Resend account and add the domain `oakmonte.store`. It asks for a few DNS records in
   Cloudflare. They sit on their own names, so Zoho keeps receiving mail as before.
2. Make a key that can only send, and set it as `RESEND_API_KEY` on Vercel, for Production and for
   Preview (the test site). `EMAIL_FROM` is optional; it is `Oakmonte <orders@oakmonte.store>`.
3. Redeploy, then place a test order with your own address.

The free plan sends 100 a day, 3,000 a month (checked 2026-12-25). The daily reminders only ever run
on live, because Vercel runs crons on production alone.

---

## 2. Needs a decision

### 2.1 OAuth `state` bound to the seller · fixed 2026-12-08

Shopify / Instagram connect: `state` is signed and names store, user, nonce and expiry
(`connect-state.server.ts`). The provider's redirect only forwards to `/connect/<provider>`;
the connection is made by that page's signed-in POST, accepted only from the user the state
names who still owns the store. App attempts bounce back to the app to finish there.

### 2.2 Two-factor auth

Supabase supports TOTP; 0 factors enrolled, no enrolment UI or recovery codes. Should be a
launch gate for sellers holding bank details.

### 2.3 Apple sign-in · live since 2026-09-24 (checked 2026-12-03)

`APPLE_SIGN_IN_ENABLED` is `true` and Supabase's Apple provider is on with Services ID
`store.oakmonte.web` (Apple names it "Oakmonte"); 6 accounts had signed in with Apple by
2026-12-03. The Apple team behind it is an individual membership whose Account Holder's
device Diadem doesn't have to hand, so changes in the developer portal need that person once
(see `ios/README.md` for the one-time list: invite Diadem's own Apple ID as Admin, enable the
App Store Connect API, create the APNs key). Diadem's own enrollment is still blocked on ID
(the NIMC card is rejected; needs a passport or driver's licence) -- and per the first trap
below, a second team of Diadem's own would orphan those Apple accounts unless the app is
transferred with Apple's user-migration step.

The iOS app signs in natively (`src/lib/native/apple-sign-in.ts`): Supabase's Apple provider
must list `store.oakmonte.app` under Client IDs beside `store.oakmonte.web`.

Traps that will cost real time if not known when this resumes:

- **Never start a second Apple team.** The user identifier is scoped to the team, not the
  client — a new team means every existing user is a new person to Supabase. Convert
  Individual → Organization instead (an Apple support request; preserves Team ID/certs/keys).
- **Domains field ≠ Return URLs field**, different formats: `lzyflkrqexxuyxyudvbw.supabase.co`
  (no protocol) vs. the full callback URL. Register only the callback that exists today —
  Apple rejects any `redirect_uri` it doesn't already know, so a future custom-domain move
  needs the new callback added _alongside_ the old one before activating, not instead of it.
- **The client secret expires at 6 months and fails silently for everyone.** Record the real
  expiry the day it's generated and calendar a reminder two weeks out.
- Costs ~₦43,900/yr (Nigeria-tier pricing, not the $99 US price).

### 2.4 Where "How did you hear about us?" sits in the flow

Currently interrupts the middle of all three onboarding flows; attribution is usually better
collected after the user has something to lose. One-line move in `FLOWS`
(`src/lib/onboarding-flow.ts`) — stayed put because it's a product call, not a bug.

### 2.5 Size chart — coverage holes, not architecture

`size-chart-config.ts` + `SizeChartSheet` are real and persist actual cm measurements to
`product_size_measurements`. The tree was trimmed 2026-09-26 (Apparel & Accessories → Fashion,
880 leaves → 426; the Fashion branch alone went 627 → 173). What's left is coverage: leaves
with no guide (Blouses, Sweaters, Jackets, Maxi Dresses, Kids' Tops, …) still get the blank
manual sheet. The planned fix is preset measurement lists for those, not more artwork. Three
categories stay manual on purpose, not as gaps to close:

- **Footwear** — a shoe has no lettered spans to measure; `SHOE_SIZE_SYSTEMS` replaces the
  clothing ladder in the manual picker instead.
- **Costume sets, capes & cloaks, accessories** — no single chart fits a bundle or a drape.
- **Bodycon dresses** — the guide artwork labels two different spans both `B`; needs
  relabelled art, not a chart definition.

`size-chart/IMAGE-COMPLAINTS.md` records which guide art already in that folder was left
unwired on purpose, and why — check it before wiring more.

---

## 3. Small, unblocked

### 3.1 Fonts don't match the landing

Landing uses Archivo Black + Inter; onboarding uses Cormorant Garamond for headings. Last
brief was colour only, so left alone deliberately — the two will read as different products
side by side until someone picks this up.

### 3.2 Session tokens live in localStorage · by design, for now

Standard for a Supabase SPA. Moving to httpOnly cookies means an SSR cookie-auth rewrite
across every route — not worth it before launch, worth knowing.

### 3.5 Staff back-office (`/staff`) · applied 2026-11-09

`/staff` (support inbox, account lookup, set up a store for a client, "open as client") is gated
server-side by `requireStaff()` in `src/lib/staff.server.ts` against `public.staff_members`.
`20261109120000_staff_back_office.sql` was applied 2026-11-09 via the Supabase MCP; Diadem is the
one `admin` row. Staff sign in at `/staff` with a name and their own password: the name is
`<name>@staff.oakmonte.store` (`src/lib/staff-logins.ts`), an ordinary Supabase email/password
login that never receives mail. An admin adds people in `/staff/team`, which makes the login and
a one-time `/staff-setup#t=…` link (a recovery token) the person opens to choose their password;
the same button resets a forgotten one. Only staff-domain logins can get such a link.
Audit trail: `public.staff_actions` (replies, stores created, every open-as-client link).
Types regenerated and `staff.server.ts` on typed `.from(...)` (2026-12-08). PostHog is live on production (keys set 2026-12-08; not on the preview twin, so test orders stay out of the numbers). Not done:
the inbox only groups the newest 2000 support messages (see `api.staff.inbox.ts`).

### 3.6 Five empty columns to drop · written 2026-12-25, not applied

`20261225120000_drop_unused_columns.sql` drops `products.category_id` (its table is long gone) and
the four Shopify columns on `stores` (moved to `store_credentials`). In this order, or imports and
the staff page break:

1. The import worker without them: branch `drop-unused-columns` in the worker's own repo.
2. The app without them live (the staff account page read `stores.shopify_shop_domain`).
3. Apply the migration (it refuses if any of them has data), then regenerate the types.

### 3.7 Files left by accounts deleted before 2026-12-26

Deleting an account now deletes its files too (`src/lib/account-files.server.ts`). Accounts deleted
before that left theirs on Bunny. Clearing them means comparing the folder names there with the
accounts and stores that still exist. Deleting a single post or product still leaves its file until
the account goes.

### 3.4 A video draft loses its saved sound track

Repro: camera in Video mode → after-shot → Sound → pick a track → save as draft → reopen from
Drafts. The track is silently gone. Cause: after-shot never sets `media.origin`, so
`editorFor` (`create.drafts.tsx`) sends the draft to the video editor, whose audio model is a
mixdown baked into the MP4 — it has nowhere to put a detached `audio_url` and drops it. Fixing
it properly means giving the video editor a detached-audio concept it doesn't have; gating
Sound to photos-only in after-shot would remove something that works today (posting a video
with a track is fine — only the draft round trip loses it). Data loss, not a licence
breach — nothing republishes without its credit, which is what makes it safe to leave for now.

---

## Decided against — don't reintroduce

- **Encrypting message bodies and payout account numbers.** Removed 2026-10-04 (`2c40866a`);
  confirmed 2026-11-01: staff need to read them. Tokens stay encrypted (§1.5).

- **Sellers uploading their own audio file to a post.** Removed 2026-09-11, four days after
  shipping. Oakmonte would be _hosting and distributing_ the track under a post selling
  something — commercial distribution we hold no licence for, with no takedown process to
  back it up. Use the sound catalogue (`sound-providers/`) instead; if voiceover or
  brand-owned audio comes back, build it as in-app recording, not a file picker.
- **A device-audio picker anywhere in the create flow.** Same reasoning as above — removed
  from the camera, photo editor, video editor and (2026-10-06) the studio, whose Sound tool
  now opens the library's Music / Effects sheet instead.
- **Mixed photo/video carousels.** A carousel is photos-only. The video editor already exists
  to weld multiple clips into one MP4; a second, worse way to combine clips would compete
  with it, and the feed can't decide whether a mixed post is swiped or watched.

## Not a bug — do not "fix" these

- **`profile_stats` and `public_profiles` show as Supabase advisor ERRORs**
  (`security_definer_view`). Both are deliberately plain views exposing only non-sensitive
  columns (follower counts; username/display name/avatar/bio) — false positives for this
  design.
- **Hard-refreshing `/create/after-shot/studio` drops a pending capture.** The camera handoff
  is an in-memory module variable because the payload is a `Blob`, and client-side navigation
  never reloads the page.
