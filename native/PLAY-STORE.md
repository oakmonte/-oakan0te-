# Google Play launch: Oakmonte for Android

`store.oakmonte.app`, "Oakmonte". A Capacitor 8 shell around https://oakmonte.store. Written
2026-12-03. Policy facts were checked against Google's help pages that day and are linked. Play
Console menus get renamed now and then, so if a path below doesn't match, search the Console for
the page name.

Build, signing and push setup live in `native/README.md`. Listing art lives in
`native/play-listing/`. This file covers the Play Console side and the Data safety answers.

**The long pole:** a personal account can't publish to production until **12 testers** have
stayed opted in to a **closed test** for **14 days in a row**. Get a closed test live as early as
you can. Everything else fits inside those two weeks.

---

## 1. Launch checklist

Tags: **[Diadem]** = you, in a browser or on your phone. **[Claude]** = code or doc work in the repo.

### Week 0: account and app shell

1. **[Diadem] Create the developer account.** Go to https://play.google.com/console/signup. The fee
   is a one-time US$25. Play doesn't accept prepaid cards. You must be 18+. ([fee and
   steps](https://support.google.com/googleplay/android-developer/answer/6112435))
   - **Personal vs organization.** Pick **personal** unless Oakmonte is already a registered
     business with a D-U-N-S number.
     - An **organization** account needs a D-U-N-S number (free from Dun & Bradstreet, takes up to
       30 days), a website, and a verified org phone. The payments-profile name and address must
       match the D&B record exactly. Organization accounts skip the 12-tester rule.
       ([account types](https://support.google.com/googleplay/android-developer/answer/13628312))
     - A **personal** account is faster to open but has to do the closed test (step 6). Your legal
       name and country show on the public listing. Your full address shows only if you monetize,
       and Oakmonte doesn't (no paid app, no in-app purchases).
   - **Identity verification.** Google may ask for a government ID (an original, not a photocopy;
     in colour) and a credit card, both in your legal name. Allow about 3 business days, and you
     can't publish until it clears. If the details are invalid, the $25 isn't refunded.
   - **Device verification (personal only).** Install the **Play Console** app on a real,
     non-rooted Android phone running Android 10+. Sign in as the account owner, pick the developer
     account and tap **Verify**. It takes under a minute.
     ([device verification](https://support.google.com/googleplay/android-developer/answer/14316361))
   - The signup form also asks for **trader status** (EU/UK law). If you won't distribute in the
     EU or UK, answer accordingly.

2. **[Diadem] Create the app.** Go to **Home → Create app**.
   - App name: `Oakmonte`. Default language: English (United Kingdom) or English (US).
   - App or game: **App**. Free or paid: **Free**. Free can never be changed to paid later.
   - Accept the declarations.

3. **[Diadem] Turn on Play App Signing and make the upload key.**
   - Run `native/scripts/new-upload-key.ps1` once and back up the `.jks` file and its passwords
     somewhere that isn't the repo (a password manager or USB).
   - Google holds the **app-signing key**. You hold only the **upload key**. Losing the upload key
     can be fixed with a reset request to Google. Losing the app-signing key can't happen, because
     Google keeps it.
   - On the first upload, **Test and release → App integrity → Play app signing** is enabled by
     default. Keep "Let Google manage and protect your app signing key".

4. **[Claude] After the first upload, fill in `assetlinks.json`.**
   - Diadem copies the **App signing key certificate → SHA-256** from **Test and release → App
     integrity → App signing** and pastes it in chat.
   - Claude puts it in `public/.well-known/assetlinks.json`. `sha256_cert_fingerprints` is empty
     today, so passkeys can't work in the Play build until this lands.
   - Also add the upload-key SHA-256 if you side-load release builds for testing. Those builds are
     signed by the upload key, not by Google.
   - Then deploy and check https://oakmonte.store/.well-known/assetlinks.json.

5. **[Diadem + Claude] Firebase, so push works in the test build.**
   - [Diadem] Create a Firebase project and add an Android app with package
     `store.oakmonte.app`.
   - [Diadem] Download `google-services.json` into `android/app/`.
     - [Claude] It is **not** gitignored yet (checked with `git check-ignore`). Add it to
       `.gitignore` before the file appears, or make a deliberate choice to commit it. It isn't a
       secret, but it is per-project config.
   - [Diadem] Create a service-account key and paste its JSON into the Vercel env var
     `FCM_SERVICE_ACCOUNT` (read by `src/lib/push.server.ts:136`).
   - Don't add Firebase Analytics or Crashlytics. The Data safety answers below assume FCM only.
   - Steps: `native/README.md` → "Push notifications".

### Week 0–1: closed test (start the 14-day clock)

6. **[Diadem] Closed testing: 12 testers for 14 continuous days (personal accounts made after 13
   Nov 2023).** Source: [App testing requirements for new personal developer
   accounts](https://support.google.com/googleplay/android-developer/answer/14151465).
   - "At least 12 testers must be opted in to your closed test" when you apply.
   - They must have been "opted in continuously for the preceding 14 days". If someone opts out
     and back in, their count restarts.
   - Only **closed** testing counts. Internal testing is optional and doesn't satisfy the rule.
   - **Recruit 15–20 people, not 12**, so a dropout doesn't reset you.
   - Testers must actually use the app. Google looks at engagement and can make you keep testing.
     Give testers a short script: sign up as a seller, add a product, post a video, message
     another tester, place a test order.

7. **[Diadem] Set up the closed track and testers.** Go to **Test and release → Testing → Closed
   testing → Create track**, or use the default "Closed testing - Alpha".
   ([closed testing setup](https://support.google.com/googleplay/android-developer/answer/9845334))
   - **Testers tab:** choose **Google Groups** or an **email list**.
     - A Google Group is easiest. Create `oakmonte-testers@googlegroups.com` and send people the
       join link. Testers must join the group before they can opt in.
     - An email list holds up to 2,000 addresses. Each address must be the Google account that
       person uses in the Play Store on their phone.
   - **Feedback URL or email:** add `support@` or a Google Form. It shows on the opt-in page.
   - **Countries:** pick at least Nigeria.
   - **Create release:** upload the signed `.aab` from `native/scripts/build-release.ps1`. Raise
     `versionCode` in `android/app/build.gradle` on every upload. Add release notes, then **Review
     → Start rollout to Closed testing**.
   - The **opt-in link** appears only once the release status is **Published**. The first review
     can take hours to a few days. Send testers the link. Each one taps **Become a tester**, then
     installs from the Play Store link on the same page.
   - **Testers must stay opted in for all 14 days.** Tell them not to tap "Leave the program", and
     not to uninstall until you say so.

   **Before step 7 will publish, these App content items must be filled in.** Steps 8–14 below.
   Do them on day 0 alongside steps 2–3.

### App content (Policy and programs → App content)

8. **[Diadem] Privacy policy:** `https://oakmonte.store/privacy`.
   - [Claude] The policy doesn't yet name every processor the app uses. Missing: Firebase Cloud
     Messaging, Google Maps Platform (Places and Geocoding), OpenStreetMap Nominatim, Apple
     sign-in, Bumpa, and the email/OTP sender.
   - [Claude] It also doesn't say that notification previews travel through Google's FCM. Add all
     of these to `src/routes/privacy.tsx` before submitting. See §2.4.

9. **[Diadem] App access → "All or some functionality is restricted".**
   - Add instructions: "Tap Sign in → enter email and password below. This is a seller account
     with a store, products, a video post and an order."
   - **[Diadem] creates the demo seller account** on production (onboarded, store named, a few
     products, one video, one test order).
   - It must sign in **with a password**, not an emailed code. Reviewers can't read your inbox.
   - Type the username and password **only into Play Console**. Never put them in chat, the repo
     or the listing.
   - Keep the account working for as long as the app is listed. Reviewers come back for every
     update.

10. **[Diadem] Ads → "No, my app does not contain ads".**
    - Verified: there are no ad or analytics SDKs anywhere. A grep for admob, adsbygoogle, gtag,
      GTM, Meta pixel, PostHog, Sentry, Mixpanel, Amplitude, Hotjar, Clarity, Plausible, Umami and
      `@vercel/analytics` matched only ordinary words in code comments ("plausible", "amplitude").
      `android/app/build.gradle` has no `play-services-ads` or `firebase-analytics`.
    - **Advertising ID:** answer **No**.
    - [Claude] After the first release build, check the merged manifest for
      `com.google.android.gms.permission.AD_ID`. If a dependency added it, add a
      `tools:node="remove"` for it.

11. **[Diadem] Content rating.** Fill in the IARC questionnaire at **App content → Content
    ratings**. Every app needs a rating before it can be published
    ([content ratings](https://support.google.com/googleplay/android-developer/answer/9898843)).
    Suggested answers below. Check the exact wording in the Console.
    - **Category:** "Social networking, forums, blogs and UGC sharing". Users post videos and
      message each other. The commerce-only category would undersell the UGC, and an inaccurate
      rating is a policy violation.
    - **Violence, fear, sexuality, nudity, language, drugs/alcohol/tobacco, gambling, crude
      humour:** No.
      - Fashion sellers may post swimwear or lingerie. That is user content governed by the Terms'
        "Prohibited Conduct" section (`src/routes/terms.tsx:241`), not content the app ships.
    - **Users can interact or exchange content:** **Yes** (direct messages, public video feed).
    - **Shares the user's current location with other users:** **No**.
      - "Use my location" only fills in an address field.
      - A seller's pickup address is a business address, not a live location.
    - **Digital purchases:** **No**. Only physical goods, paid through Paystack.
    - **Unrestricted web access:** **No**. The WebView only loads oakmonte.store, and other links
      open in the browser.
    - Expect roughly **Teen / PEGI 12 / USK 12** with an "Users Interact" notice.

12. **[Diadem] Target audience and content: choose 18+ only (recommended).**
    ([target audience](https://support.google.com/googleplay/android-developer/answer/9867159))
    - **Why 18+:**
      - The app is a seller tool. The Terms already require 18+ to sell or receive payouts
        (`src/routes/terms.tsx:103`). On sellers-only, buyers check out anonymously on the web
        storefront.
      - It has stranger-to-stranger DMs and a public UGC feed.
      - It handles money and bank details.
      - Choosing **only 18 and over** keeps the app out of the Families policy entirely and lets
        you turn on "Restrict minor access".
    - **Why not 13+:**
      - 13–15 and 16–17 count as children in some locales. That brings extra review and ad/SDK
        rules for no gain, because under-18 buyers can still shop on the website.
    - **Appeal to children:** No. The listing has no cartoon or young characters.
    - Mismatch to flag: the Terms allow accounts from 13 (`terms.tsx:97`) and the privacy policy
      mentions 13–17s (`privacy.tsx:238`). Either is fine with an 18+ Play audience, but see
      question 6.

13. **[Diadem] Data safety.** Use §2 below. Deletion URL: `https://oakmonte.store/data-deletion`.

14. **[Diadem] The other declarations.**
    - **Financial features** (required of every app, even ones with none
      ([source](https://support.google.com/googleplay/android-developer/answer/13849271))):
      **"My app doesn't provide any financial features"**.
      - Reasoning: buyers pay for physical goods on Paystack's own hosted checkout. There is no
        wallet or stored balance, no person-to-person transfers, no loans and no crypto.
      - Seller payouts are sales settlement done by Paystack.
      - This is a judgement call: Oakmonte does hold sale proceeds until it releases payouts. If
        Play rejects it, the nearest option is "Payments and transfers → Mobile payments and
        digital wallets". Diadem to confirm.
    - **Health apps:** "My app does not have any health features".
    - **Government apps:** No. **News apps:** No. **COVID-19 apps:** not applicable.
    - **Data deletion:** in Data safety (step 13).
    - **Play Billing** isn't needed. Physical goods are exempt from Google Play billing
      ([payments policy](https://support.google.com/googleplay/android-developer/answer/9858738)).

15. **[Diadem] Main store listing.** Go to **Grow users → Store presence → Main store listing**.
    ([text limits](https://support.google.com/googleplay/android-developer/answer/9859152),
    [graphics](https://support.google.com/googleplay/android-developer/answer/9866151))

    | Field | Limit | Ready in repo |
    |---|---|---|
    | App name | ≤ 30 chars | "Oakmonte" |
    | Short description | ≤ 80 chars | to write |
    | Full description | ≤ 4,000 chars | to write |
    | App icon | 512×512 32-bit PNG, ≤ 1 MB | `native/play-listing/icon-512.png` |
    | Feature graphic | 1024×500 JPEG or 24-bit PNG, no alpha | `native/play-listing/feature-graphic.png` |
    | Phone screenshots | 2–8, PNG/JPEG ≤ 8 MB, 320–3,840 px per side, 9:16 | `screenshot-1..4.png` |

    - For Play to feature the app it wants **≥ 4 screenshots at ≥ 1080 px** (portrait 1080×1920
      or larger).
    - Also set the category (**Shopping**), a contact email (shown publicly) and the website.

16. **[Claude] Target API level.**
    - New apps and updates must target **Android 16 / API 36**
      ([target API policy](https://support.google.com/googleplay/android-developer/answer/11926878)).
    - `android/variables.gradle` already has `targetSdkVersion = 36`, `compileSdkVersion = 36` and
      `minSdkVersion = 24`. Nothing to do now.
    - Expect API 37 to be required around August 2027.

### Weeks 1–3: during the 14 days

17. **[Claude] Fix the blockers in §3** (account deletion, UGC reporting, privacy-policy
    processors). The app content declarations have to be true when Google reviews the production
    application.
18. **[Diadem] Push updates to the closed track** whenever something changes. Bump `versionCode`
    each time. Updating the build doesn't reset the 14-day clock; testers opting out does.
    - Write down what testers reported and what you changed. The production application asks for
      both.

### Week 3+: production

19. **[Diadem] Apply for production.** Go to **Dashboard → Apply for production**. It unlocks once
    12 testers have been opted in for 14 days.
    - Three sections:
      - **About your closed test:** how easy testers were to recruit, whether they used every
        feature, and a feedback summary plus how you collected it.
      - **About your app:** audience, value proposition, and expected first-year installs.
      - **Production readiness:** what you changed after testing and how you decided it was
        ready.
    - Answers are lost if you leave a page before clicking **Next**. Draft them in a doc first.
    - Review "usually takes seven days or less". Google may tell you to keep testing if engagement
      was thin. ([source](https://support.google.com/googleplay/android-developer/answer/14151465))
20. **[Diadem] Release to production.** Go to **Test and release → Production → Create release**
    and promote the tested build.
    - Countries: start with Nigeria and add more later.
    - A staged rollout (for example 20%) is optional.
    - The production review is separate from the application and can take a few days.

**Realistic timeline:**

| Stage | Time |
|---|---|
| Account plus ID verification | ~3–5 days |
| First closed test live | ~1–3 days |
| Tester opt-in period | 14 days |
| Production-access review | ≤ 7 days |
| Production review | 1–3 days |
| **Total** | **about 4–5 weeks from signup** |

**Review risk to know about.** Play's spam / minimum-functionality policy targets apps that are
"just a website". Oakmonte owns the site and the app adds native push, camera and mic, gallery
saves, the share sheet, passkeys and an offline page. Show those in the screenshots and mention
them in the description and the production application.

---

## 2. Data safety draft

**Key rule: everything the site collects counts.** Play's definition of "collected" covers data
"from webviews your app controls"
([Data safety definitions](https://support.google.com/googleplay/android-developer/answer/10787469)).
The whole app is a WebView of oakmonte.store, so everything the site sends to our servers counts,
not just the native plugins.

Definitions that matter here:

- **Shared** means a transfer to a third party. It **excludes** service providers that process
  data for us (Supabase, Vercel, Bunny, Paystack, Shipbubble, Google Maps and FCM, Resend). It
  also excludes transfers the user starts and expects, such as a buyer's address going to the
  seller they ordered from. So **"Shared" is No for every row**.
- **Optional** means every user can choose not to provide it.
- **Ephemeral** means kept in memory only for the request.

### 2.1 Top-level answers

| Question | Answer |
|---|---|
| Does your app collect or share any of the required user data types? | **Yes** |
| Is all user data encrypted in transit? | **Yes**: the WebView loads `https://oakmonte.store` (`capacitor.config.ts`). There's no `usesCleartextTraffic` or network-security override in `android/app/src/main`. Supabase, Bunny, Paystack, Shipbubble, Google and FCM are all HTTPS. |
| Do you provide a way for users to request that their data is deleted? | **Yes**: in-app at **Settings → Delete account** (`src/routes/settings.tsx` → `src/routes/api.account.delete.ts`), on the web at `https://oakmonte.store/data-deletion`, and by email. **Only once the §3 deletion bugs are fixed.** |
| Account creation | "Username and password" plus "OAuth" (Google, Apple). Passkeys also exist. |
| Delete-account URL | `https://oakmonte.store/data-deletion` |

### 2.2 Data types

Purposes key: **AF** App functionality · **AM** Account management · **DC** Developer
communications · **FP** Fraud prevention, security and compliance.

| Play data type | Collected? | Required / optional | Purposes | Evidence and notes |
|---|---|---|---|---|
| **Location: Precise** | Yes | Optional | AF | Coordinates come only from tapping "use my location" (`src/lib/current-location.ts:76,94`, which posts to `/api/shipping/reverse-geocode` at line 161). That route reverse-geocodes through Google Geocoding (`src/lib/places.server.ts:78`) and OSM Nominatim (`src/routes/api.shipping.reverse-geocode.ts:31,117`). Results are cached in `geocode_cache`, keyed by coordinates rounded to about 11 m (`api.shipping.reverse-geocode.ts:61`; migration `20261020120000_geocode_cache.sql`), with no user ID. A seller's pickup pin is stored on the store (`stores.pickup_lat/lng`; `src/routes/api.store.locations.verify.ts:47,72`) and sent to Shipbubble. **Not ephemeral**, because it is stored. Typing an address always works instead. |
| **Location: Approximate** | No | — | — | Nothing derives location from IP. `x-forwarded-for` is used only for in-memory rate limiting (`src/routes/api.orders.ts:38` and others). Diadem to confirm no Vercel geo headers are stored. |
| **Personal info: Name** | Yes | Required | AF, AM | `profiles.display_name`, store `brand_name`, Google/Apple profile name (`src/lib/auth.ts:31`), recipient name on buyer addresses, and the payout `account_name`. |
| **Personal info: Email address** | Yes | Required | AF, AM, DC | Auth email, `profiles.personal_email`, `stores.business_email`, `orders.guest_email` (`src/routes/api.orders.ts:115`). Sent to Paystack as the payer email (`api.orders.ts:184`). Sign-in codes are emailed (Diadem to confirm which SMTP provider Supabase Auth uses, e.g. Resend). |
| **Personal info: User IDs** | Yes | Required | AF, AM | Supabase user UUID, `personal_username`, `store_username`. Anonymous buyer sessions also get a user ID (`src/lib/buyer-session.ts`). |
| **Personal info: Address** | Yes | Optional | AF | `buyer_addresses` (`20261007120000_orders_checkout.sql:19-26`), `orders.ship_to`, store pickup address. Sent to Shipbubble for validation and quotes (`src/routes/api.shipping.address.ts:68`). Needed only for delivery orders or a seller's pickup point. |
| **Personal info: Phone number** | Yes | Optional | AF | `buyer_addresses.phone` (required when adding an address), `profiles.personal_phone`, `stores.business_phone`. Sent to Shipbubble for delivery. |
| **Personal info: Other info** | Yes | **Required** (date of birth) | AF, FP | Date of birth is required in seller onboarding (`src/routes/choose-username.tsx:188-195`). Gender is optional (`:233`). Both are used to enforce the age rules in the Terms. Diadem to confirm both are still wanted. |
| Race, politics, religion, sexual orientation | No | — | — | |
| **Financial info: User payment info** | **No** | — | — | Card details never touch Oakmonte. `initializeTransaction` returns Paystack's hosted `authorization_url` (`src/lib/paystack.server.ts:34-53`), and the page navigates to it (`src/components/checkout/DeliveryCheckout.tsx:377`). In the app that page stays in the WebView (`OakmonteWebViewClient.java`), but it is Paystack's own page: card details go to Paystack, never to Oakmonte's servers. |
| **Financial info: Purchase history** | Yes | Optional | AF | `orders`, `order_items`, `order_payments`, `order_events`. Required only for people who buy or sell. |
| **Financial info: Other financial info** | Yes | Optional (sellers who want payouts) | AF, FP | `store_payout_accounts` (bank name, account number, account name; plain text by decision). Sent to Paystack for name resolution and transfers (`src/lib/payouts.server.ts:69-94`). |
| Credit score | No | — | — | |
| **Health and fitness** | No | — | — | Body measurements and a full-body photo (`fit_profiles`, `src/routes/find-your-fit.tsx:836-848`) exist only in the creator and curator onboarding flows, not in the seller flow (`FLOWS.seller`). Diadem to confirm those flows can't be reached on sellers-only. If they can, declare **Health info: Optional, AF**. |
| **Messages: Other in-app messages** | Yes | Optional | AF | `messages` table and `support_messages`. Message bodies are plain text by decision. Notification previews (sender name plus the first 100 characters, or "Photo" / "Voice note") go through Google FCM (`src/lib/push.server.ts:204-275`). FCM is a service provider, so not shared. |
| Messages: Emails, SMS | No | — | — | |
| **Photos and videos: Photos** | Yes | Optional | AF | Product, store-piece and theme images go to Bunny Storage (`src/routes/api.products.upload-image.ts:28-30`). Avatars go to Supabase `avatars`. Chat photos go to Supabase `chat-media` (`src/lib/chat/db.ts:250`). The app uses the camera and photo picker. There is no storage permission. |
| **Photos and videos: Videos** | Yes | Optional | AF | Post videos are uploaded straight to Bunny Stream over TUS (`src/lib/post-media-upload.ts:15`). |
| **Audio: Voice or sound recordings** | Yes | Optional | AF | Chat voice notes (message kind `audio`, in `chat-media`) and the audio track of recorded videos. `RECORD_AUDIO` is in the manifest. |
| Audio: Music files | No | — | — | The sound library is streamed from Jamendo, ccMixter and Wikimedia (`src/lib/sound-providers/`). Only search terms leave our server; nothing is uploaded from the user. |
| **Files and docs** | Yes | Optional | AF | Sellers can upload a CSV catalogue (`src/routes/api.import.csv.ts`). Diadem to confirm this is reachable on sellers-only; if not, answer No. |
| Calendar, Contacts | No | — | — | |
| **App activity: Other user-generated content** | Yes | Optional | AF | Store bio, product listings, post captions, reviews or offers, follows. |
| App activity: In-app search history | No | — | — | Place-autocomplete queries are passed through to Google and not stored (`src/routes/api.places.autocomplete.ts`), so they're ephemeral. Diadem to confirm product search isn't logged. |
| App activity: App interactions, Installed apps, Other actions | No | — | — | No analytics SDK. No view or impression tracking table found. Diadem to confirm the "insights" lane isn't live on sellers-only. |
| Web browsing history | No | — | — | |
| **App info and performance** (crash logs, diagnostics) | **No** | — | — | `src/lib/error-capture.ts` keeps the last error **in memory** for `server.ts` and sends nothing. `src/lib/lovable-error-reporting.ts` only calls `window.__lovableEvents` / `__lovableReportRuntimeError`, which exist only inside the Lovable editor preview. Production loads no lovable.js (checked `__root.tsx`; its only external origins are Google Fonts). Server-side `console.error` ends up in Vercel runtime logs, which are server logs, not device data. |
| **Device or other IDs** | Yes | Optional (only if notifications are allowed) | AF | The FCM registration token is stored in `push_devices` (`supabase/migrations/20261201120000_push_devices.sql`, `src/routes/api.push.devices.ts`). The FCM SDK also creates a Firebase installation ID ([Firebase disclosure](https://firebase.google.com/docs/android/play-data-disclosure)). |

### 2.3 Third parties (all service providers, so "not shared")

| Provider | Gets | Code |
|---|---|---|
| Supabase | Database, auth and storage: everything above | `src/lib/integrations/my-supabase/*` |
| Vercel | Hosting. Sees every request and IP; runtime logs | `vercel.json` |
| Bunny.net | Product, theme and post images; post videos | `api.products.upload-image.ts`, `post-media-upload.ts` |
| Paystack | Payer email, amount, order metadata; seller bank details for payouts | `src/lib/paystack.server.ts`, `src/lib/payouts.server.ts` |
| Shipbubble | Buyer name, phone, address; seller pickup address and pin | `src/lib/shipping.server.ts`, `api.shipping.address.ts` |
| Google Maps Platform | Address autocomplete text, coordinates for reverse geocoding | `src/lib/places-google.ts`, `src/lib/places.server.ts` |
| OpenStreetMap Nominatim | Coordinates (server-to-server, no user ID) | `api.shipping.reverse-geocode.ts` |
| Google FCM | Push token, notification title and body (message previews) | `src/lib/push.server.ts` |
| Google / Apple sign-in | OAuth, only if the user picks it | `src/lib/auth.ts:429-494` |
| Email/OTP sender (Resend?) | Email address | Configured in Supabase Auth. Diadem to confirm |
| Jamendo, ccMixter, Wikimedia | Search terms only, from our server | `src/lib/sound-providers/` |
| Instagram, Shopify, Bumpa | OAuth tokens (encrypted with `encryptField`), catalogue import. Seller opt-in | `api.instagram.*`, `api.shopify.*`, `api.bumpa.connect.ts` |

**Not present:** ad SDKs, analytics (Vercel Analytics or Speed Insights, PostHog, gtag/GTM, Meta
pixel), and crash reporters (Sentry, Crashlytics).

### 2.4 Privacy-policy gaps to close before submitting [Claude]

`src/routes/privacy.tsx` lists its processors at about lines 178–200: Vercel, Bunny, Paystack,
Shipbubble, Google sign-in, Instagram/Shopify. It doesn't mention:

- Firebase Cloud Messaging, and that notification text passes through Google
- Google Maps Platform (Places and Geocoding)
- OpenStreetMap Nominatim
- Apple sign-in
- Bumpa
- The email/OTP provider
- Supabase as storage for chat photos and voice notes

The Data safety form and the privacy policy must agree.

---

## 3. Blockers found in the code

**3.1 Account deletion probably fails for anyone who has an order.** (Play requires deleting
everything you declare, [account deletion
policy](https://support.google.com/googleplay/android-developer/answer/13327111).)

The comment in `src/routes/api.account.delete.ts` lists the "NO ACTION" foreign keys as of
2026-09-16, before orders existed. The later migration `20261007120000_orders_checkout.sql` added:

- `orders.store_id → stores(id)` with no `on delete` (line 43), and the same for
  `payout_ledger.store_id` (line 101).
  - Deleting a **seller who has ever had an order, even an unpaid one**, cascades
    profile → stores, hits that FK, and returns 500 "Could not delete account".
- `orders.buyer_id → auth.users(id)` with no `on delete` (line 40). Also
  `order_payments.confirmed_by` (line 88).
  - For a **buyer with an order**, the profile (and with it their messages) is deleted first.
  - Then `auth.admin.deleteUser` fails, leaving a half-deleted account. `push_devices` and
    `buyer_addresses` survive, because they cascade from `auth.users`.

Before fixing, confirm against the live DB with the `information_schema` query the route's
comment describes. The fix is a migration plus a code change:

- Anonymise rather than delete orders: set `buyer_id` to null; detach or soft-delete the store,
  or make `store_id` nullable.
- This matches `data-deletion.tsx`'s promise to keep order and payout records for 6 years.

**3.2 Deletion leaves media behind.** The route says so itself ("Not handled: files already
sitting in the … storage buckets"). Left behind:

- Supabase `avatars` and `chat-media`
- Bunny Storage images and Bunny Stream videos

Play's policy says to delete from service providers too. Either delete them in the route or
state a retention or cleanup window in the privacy policy.

**3.3 No in-app "Report" for public content.** Play's [UGC
policy](https://support.google.com/googleplay/android-developer/answer/9876937) requires:

- reporting of objectionable content **and users**
- blocking for one-to-one interaction
- ongoing moderation
- terms the user accepts before posting

Current state:

- Messages have report and block (`message_reports`, `user_blocks`, `src/components/messages/MessageMenu.tsx`).
- Sign-up links the Terms (`AuthPanel.tsx:831`).
- I found **no report action on feed videos, posts, products or stores**. Add a "Report"
  option (for example into `message_reports`, or a new `content_reports` table with RLS) before
  applying for production.

**3.4 `assetlinks.json` has no fingerprints yet.** See step 4.

---

## 4. Open questions for Diadem

1. **Personal or organization account?** Personal means 12 testers for 14 days. Organization
   means a D-U-N-S number and a registered business. Is Oakmonte registered with the CAC?
2. **Twelve-plus testers:** who are they? Classmates and friends with Android phones and Gmail
   accounts. Aim for 15–20.
3. **Financial features:** is "no financial features" acceptable to you, given Oakmonte holds
   sale proceeds until payout? (§1 step 14)
4. Which **SMTP / email provider** does Supabase Auth send sign-in codes through?
5. Can the **find-your-fit** (body measurements), **CSV import** and **insights** screens be
   reached on sellers-only? This decides the Health, Files and App-activity rows.
6. **Age:** keep a required DOB? Should sellers under 18 be blocked at onboarding, to match the
   Terms and an 18+ Play audience?
7. **Countries for launch:** Nigeria only first?
8. **Demo reviewer account:** create a password-login seller account on production (credentials
   go only into Play Console).
