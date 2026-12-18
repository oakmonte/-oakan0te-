# App Store Connect: what to fill in for the Oakmonte iOS app

For filling in App Store Connect for the iOS app (the Capacitor shell in `ios/` that loads
https://oakmonte.store). Everything below was worked out from the code on `sellers-only` as of
2026-12-03. When the code changes, update this file, and keep sections 1 and 2 in step with each
other.

Nothing in this file is a secret. The demo account's email and password go **only** into App
Store Connect's sign-in fields. They never go in this repo or in a chat.

Contents:

1. [App Privacy answers](#1-app-privacy-the-nutrition-label)
2. [Privacy manifest](#2-privacy-manifest-iosappappprivacyinfoxcprivacy)
3. [Guideline checklist](#3-guideline-checklist)
4. [Reviewer notes (paste-ready)](#4-reviewer-notes-paste-ready)
5. [Demo account plan](#5-demo-account-plan)
6. [Listing basics](#6-app-store-listing-basics)
7. [Gaps to close before submitting](#7-gaps-to-close-before-submitting)

---

## 1. App Privacy (the "nutrition label")

Where: App Store Connect -> your app -> **App Privacy** -> Get Started.

### First questions

| Question                                                        | Answer                        | Why                                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Do you or your third-party partners collect data from this app? | **Yes**                       | Accounts, stores, orders, messages.                                                                                                                                                                                                                                               |
| Is any data used to track users? | **Verify for submission** | The code includes PostHog product analytics behind an environment setting. Review its live configuration and data uses against Apple's tracking definition and declare the data types and analytics purpose where applicable. |
| Linked to the user?                                             | **Yes, for every type below** | All of it is stored against a Supabase account ID, including the anonymous accounts buyers get when they message a seller.                                                                                                                                                        |

### Who receives data (checked in the code)

| Service                          | What it gets                                                                                                                                | Where in the code                                               |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Supabase                         | Everything in the database, sign-in, file storage (avatars, chat media)                                                                     | `src/lib/integrations/my-supabase/*`                            |
| Vercel                           | Hosts the site and server routes; normal request logs (IP, user agent)                                                                      | `vercel.json`                                                   |
| Bunny.net                        | Photos and videos (storage and delivery)                                                                                                    | `BUNNY_*` env vars                                              |
| Paystack                         | Buyer email and amount at checkout; card details are typed on Paystack's own page; seller bank details for account checks and payouts       | `src/lib/paystack.server.ts`                                    |
| Shipbubble                       | Buyer name, phone and delivery address; seller pickup address                                                                               | `SHIPBUBBLE_API_KEY` routes                                     |
| Google                           | Google sign-in (name, email, photo); Google Places gets typed address text and, when the person taps "use my current location", the GPS pin | `src/lib/places-*.ts`, `src/lib/current-location.ts`            |
| Apple                            | Sign in with Apple (name, email or relay email); push notifications through APNs                                                            | `ios/App/App/AppleSignInPlugin.swift`, `src/lib/apns.server.ts` |
| Resend                           | Email address, to send the 6-digit sign-in code (set up as Supabase Auth's email sender, not called from our code)                          | comment in `src/lib/auth.ts` (`sendEmailCode`)                  |
| Instagram (Meta), Shopify, Bumpa | Only if a seller connects them to import products                                                                                           | importer routes                                                 |

Confirm the production processor list and data uses before submitting, including PostHog if enabled. Processing for Oakmonte can still affect the collected data types and purposes declared below.

### Data types

Apple's names, in Apple's order. **Every "Yes" is: linked to the user, not used for tracking,
purpose App Functionality**, unless the row says otherwise.

| Apple category   | Data type                   | Collected?                            | What it is in Oakmonte                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Notes                                                                                                                                                                                                                                    |
| ---------------- | --------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contact Info     | **Name**                    | Yes                                   | `profiles.display_name`, `buyer_addresses.name`, `store_payout_accounts.account_name`, the name from Apple/Google sign-in                                                                                                                                                                                                                                                                                                                                                                                             |                                                                                                                                                                                                                                          |
| Contact Info     | **Email Address**           | Yes                                   | Sign-in email, `profiles.personal_email`, `stores.business_email`, `orders.guest_email`                                                                                                                                                                                                                                                                                                                                                                                                                               | Not used for marketing in the code today. If you start sending marketing email, add the purpose "Developer's Advertising or Marketing".                                                                                                  |
| Contact Info     | **Phone Number**            | Yes                                   | `buyer_addresses.phone`, `stores.business_phone`, `profiles.personal_phone`                                                                                                                                                                                                                                                                                                                                                                                                                                           |                                                                                                                                                                                                                                          |
| Contact Info     | **Physical Address**        | Yes                                   | Delivery addresses (`buyer_addresses`, `orders.ship_to`), store pickup addresses (`stores.pickup_*`, `store_locations`)                                                                                                                                                                                                                                                                                                                                                                                               |                                                                                                                                                                                                                                          |
| Contact Info     | Other User Contact Info     | No                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |                                                                                                                                                                                                                                          |
| Health & Fitness | Health | **Open** | The authenticated `/find-your-fit` route can still collect height, weight, body measurements and a body photo. Confirm the disposition of the legacy flow and finalize the declaration before submission. |
| Health & Fitness | Fitness                     | No                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |                                                                                                                                                                                                                                          |
| Financial Info   | **Payment Info**            | Yes                                   | Sellers' payout bank name, account number, account name (`store_payout_accounts`)                                                                                                                                                                                                                                                                                                                                                                                                                                     | Apple lists "bank account number" as Payment Info. Buyers' **card** details are typed on Paystack's page and never reach us, so on their own they wouldn't count.                                                                        |
| Financial Info   | Credit Info                 | No                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |                                                                                                                                                                                                                                          |
| Financial Info   | **Other Financial Info**    | Yes (judgement call)                  | What Oakmonte owes each seller and when it was paid (`payout_ledger`), payment records (`order_payments`)                                                                                                                                                                                                                                                                                                                                                                                                             | This is a seller's sales income. Declaring it costs nothing; leaving it out is arguable.                                                                                                                                                 |
| Location         | **Precise Location**        | Yes                                   | Only when someone taps "use my current location" while adding a delivery address at checkout or a store pickup location. The lat/lng is saved (`buyer_addresses.lat/lng`, `store_locations.lat/lng`, `stores.pickup_lat/lng`). Never in the background.                                                                                                                                                                                                                                                               | GPS-grade (`src/lib/current-location.ts` asks for the precise reading), so Precise, not Coarse.                                                                                                                                          |
| Location         | Coarse Location             | No                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Don't declare both. Precise already covers it.                                                                                                                                                                                           |
| Sensitive Info   | Sensitive Info              | No                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Gender (optional at sign-up) is not on Apple's list (race, sexual orientation, pregnancy, disability, religion, union membership, politics, genetics, biometrics). It goes under Other Data Types.                                       |
| Contacts         | Contacts                    | No                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | No address-book access.                                                                                                                                                                                                                  |
| User Content     | **Emails or Text Messages** | Yes                                   | Direct messages (`messages.body`) and the Support chat (`support_messages`)                                                                                                                                                                                                                                                                                                                                                                                                                                           | Stored as plain text by decision; readable by staff for support. That's still App Functionality.                                                                                                                                         |
| User Content     | **Photos or Videos**        | Yes                                   | Feed videos and photos (`posts`, `post_media`), product photos, avatars, logos, photos sent in chat (`chat-media` bucket)                                                                                                                                                                                                                                                                                                                                                                                             |                                                                                                                                                                                                                                          |
| User Content     | **Audio Data**              | Yes                                   | Voice notes in Messages (`messages.kind = "audio"`) and the sound in recorded videos                                                                                                                                                                                                                                                                                                                                                                                                                                  |                                                                                                                                                                                                                                          |
| User Content     | Gameplay Content            | No                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |                                                                                                                                                                                                                                          |
| User Content     | **Customer Support**        | Yes                                   | Support chat (`support_messages`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |                                                                                                                                                                                                                                          |
| User Content     | **Other User Content**      | Yes                                   | Product listings, captions, store bio, offers (`offers`), message reports (`message_reports`), reactions                                                                                                                                                                                                                                                                                                                                                                                                              |                                                                                                                                                                                                                                          |
| Browsing History | Browsing History            | No                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |                                                                                                                                                                                                                                          |
| Search History   | Search History              | No                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Storefront search isn't stored anywhere (no table for it).                                                                                                                                                                               |
| Identifiers      | **User ID**                 | Yes                                   | Account ID, username, store handle                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |                                                                                                                                                                                                                                          |
| Identifiers      | **Device ID**               | Yes, once push ships (judgement call) | The APNs device token, stored against the account so order and message notifications can be sent                                                                                                                                                                                                                                                                                                                                                                                                                      | Apple's definition ("device-level ID") is vague about push tokens. Declaring it is the cautious answer.                                                                                                                                  |
| Purchases        | **Purchase History**        | Yes                                   | `orders`, `order_items`, `offers`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |                                                                                                                                                                                                                                          |
| Usage Data       | **Product Interaction**     | Yes (judgement call)                  | "Last active" / delivered times in chats (`conversation_presence`), read receipts, follows                                                                                                                                                                                                                                                                                                                                                                                                                            | Used only to run Messages, but it is data about how someone uses the app. Declaring it is the cautious answer.                                                                                                                           |
| Usage Data       | Advertising Data            | No                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |                                                                                                                                                                                                                                          |
| Usage Data       | Other Usage Data            | No                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |                                                                                                                                                                                                                                          |
| Diagnostics      | Crash Data                  | No                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | No crash SDK. The app doesn't send crash reports anywhere.                                                                                                                                                                               |
| Diagnostics      | Performance Data            | No                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |                                                                                                                                                                                                                                          |
| Diagnostics      | Other Diagnostic Data       | No (judgement call)                   | Vercel keeps ordinary server request and error logs for a short time                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Normal server logs from serving the site aren't something the app collects about the user. If you want to be extra cautious, add "Other Diagnostic Data", not linked, App Functionality.                                                 |
| Surroundings     | Environment Scanning        | No                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |                                                                                                                                                                                                                                          |
| Body             | Hands / Head                | No                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |                                                                                                                                                                                                                                          |
| Other Data       | **Other Data Types**        | Yes                                   | Date of birth (asked at sign-up, `/choose-username`), gender (optional), "where did you hear about us" (`profiles.referral_source`), seller type                                                                                                                                                                                                                                                                                                                                                                      | **Purposes: App Functionality and Analytics.** Date of birth is for the age rules in the Terms. The referral answer is only used to see which channels bring sellers, and that is Analytics.                                             |

Summary: 17 types collected, all linked, none used for tracking. Two purposes in use: App
Functionality (everything) and Analytics (Other Data Types only).

---

## 2. Privacy manifest (`ios/App/App/PrivacyInfo.xcprivacy`)

The manifest ships inside the app and has to match section 1.

What it declares **now**:

- `NSPrivacyTracking` = **false**
- `NSPrivacyTrackingDomains` = **empty**
- Collected data types (all linked, not tracking, App Functionality): Name, Email Address, Phone
  Number, Physical Address, Precise Location, Payment Info, Purchase History, Emails or Text
  Messages, Photos or Videos, Audio Data, Other User Content, Customer Support, User ID.
- Required-reason API: **File Timestamp, reason `C617.1`**. `@capacitor/filesystem` reads the
  creation and modification dates of files in the app's own container (the files handed to the
  share sheet and Save to Photos). It is statically linked through Swift Package Manager, so
  its reason has to be declared in the app's own manifest.

**To add so it matches section 1** (not there yet):

| Key to add                                     | Purposes                                                               |
| ---------------------------------------------- | ---------------------------------------------------------------------- |
| `NSPrivacyCollectedDataTypeOtherFinancialInfo` | App Functionality                                                      |
| `NSPrivacyCollectedDataTypeDeviceID`           | App Functionality (once push token storage ships)                      |
| `NSPrivacyCollectedDataTypeProductInteraction` | App Functionality                                                      |
| `NSPrivacyCollectedDataTypeOtherDataTypes`     | App Functionality **and** `NSPrivacyCollectedDataTypePurposeAnalytics` |
| `NSPrivacyCollectedDataTypeHealth`             | only if `/find-your-fit` stays reachable (section 1, Health row)       |

If you decide against any judgement call in section 1, remove it here too. The two have to
agree.

---

## 3. Guideline checklist

| Guideline                                        | What Apple wants                                                                                                                        | How Oakmonte meets it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Status                                                                                                                                                                                       |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **4.2 Minimum functionality**                    | Not "just a website in a box".                                                                                                          | Native extras the website can't do: **push notifications** for new orders and messages (APNs); **camera and microphone permission granted once** and remembered (Safari asks on every visit); **native Sign in with Apple** sheet with Face ID; **share sheet and Save to Photos** for videos (`@capacitor/share`, `GalleryPlugin.swift`); **swipe from the left edge to go back** through screens and sheets; **passkeys** through associated domains, pending a signed-device check. Show these in the reviewer notes (section 4). | OK if push works on the review build. See gaps.                                                                                                                                              |
| **4.8 Login services**                           | If you offer Google sign-in, also offer an option that limits data to name and email, lets people hide their email, and doesn't track.  | **Sign in with Apple** sits beside Google on every sign-in screen (`AuthPanel.tsx`, `APPLE_SIGN_IN_ENABLED = true`) and comes first on iPhone. Email code and passkeys are offered as well.                                                                                                                                                                                                                                                                                                                                                                                         | OK                                                                                                                                                                                           |
| **5.1.1(v) Account deletion**                    | Delete the account (not just deactivate it) from inside the app, and easy to find.                                                      | **Profile tab (bottom right) -> Menu (the three-line icon, top right of the store profile) -> Settings and privacy -> Danger zone -> Delete account** -> type DELETE (and the password, if the account has one) -> **Delete permanently**. Calls `POST /api/account/delete` (`src/routes/api.account.delete.ts`), which removes the store, products, posts, messages and the sign-in itself. Accounts without a store take the same path from `/profile/<username>`.                                                                                                                | **Two problems, see gaps:** deletion fails for any seller with an order, and Sign in with Apple tokens aren't revoked.                                                                       |
| **3.1 Payments**                                 | Digital goods must use in-app purchase. Physical goods must **not**.                                                                    | Buyers pay for **physical goods** (clothes, shoes and so on, delivered by courier) through **Paystack**. That is guideline 3.1.3(e), "Goods and Services Outside of the App" (numbered 3.1.5(a) in older versions). Sellers pay nothing to use Oakmonte: it takes a 3% commission on sales (`src/lib/pricing-fees.ts`), and every theme is free. No in-app purchase needed.                                                                                                                                                                                                         | OK. **If you ever charge sellers for a plan, a premium theme or anything else digital inside the app, that needs in-app purchase**, or has to stay off the iOS app.                          |
| **5.1.1 Data collection and permission strings** | Ask only for what you need, and say why in plain words.                                                                                 | `Info.plist` has strings for Camera, Microphone, Photo Library (read and add) and Location When In Use. Location is asked only on "use my current location". Privacy policy at `/privacy`, linked from Settings -> Legal.                                                                                                                                                                                                                                                                                                                                                           | Mostly OK. The camera string mentions scanning product barcodes, but barcodes are parked (`IDENTIFIERS_ENABLED = false`); drop that clause so the string matches what the reviewer can find. |
| **1.2 User-generated content**                   | Report content, block abusive users, act on reports quickly, publish contact details, filter objectionable material.                    | **Messages:** Report a whole chat (the ⋮ menu in the chat header) or one message (long-press -> Report), with an option to block at the same time; Block / Unblock from the same menu (`ChatThread.tsx`, `ChatHeader.tsx`, `MessageMenu.tsx`). Reports go to `message_reports`, blocks to `user_blocks`. The Support chat has a "Report a seller" quick reply. Contact: contact@oakmonte.store (in Terms and Privacy). The Terms have a Prohibited Conduct section and allow content removal.                                                                                       | **Gaps:** no Report on feed videos, products or storefronts; no staff screen that lists `message_reports` (they only land in the table); no automatic filter. See gaps.                      |
| **2.1 App completeness**                         | Reviewer can sign in and see everything.                                                                                                | Demo seller account with a ready store (section 5). Sign in with email + password on `/sign-in`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | To do: create the account.                                                                                                                                                                   |
| **5.1.1(ix) / marketplace that holds money**     | Apps in highly regulated fields (banking and financial services among them) "should be submitted by a legal entity", not an individual. | Oakmonte holds buyers' payments until delivery, then pays sellers by bank transfer. A reviewer could read that as a financial service.                                                                                                                                                                                                                                                                                                                                                                                                                                              | **Risk, see below.**                                                                                                                                                                         |

### The individual-account risk (5.1.1(ix))

The Apple Developer account is an **individual** one, and Oakmonte Multiglobal Limited is still
being incorporated. A review may come back asking for an organization account. If it does:

- Answer that Oakmonte is a **marketplace for physical fashion goods**. Payments are processed
  by **Paystack**, a licensed payment processor; Oakmonte doesn't offer banking, lending, wallets
  or stored balances to buyers. Holding the payment until the buyer confirms delivery is buyer
  protection, the same as other marketplaces, and payouts go to the seller's own bank account.
- Say the company is being incorporated in Nigeria and you will move the app to an organization
  account once it is registered. Apple can convert an individual membership to an organization
  one (that needs a D-U-N-S number for the company), and the app moves with it.
- If Apple insists, the only fix is the organization account. Start the D-U-N-S request as
  soon as the company registration exists, because it takes days to weeks.

Also worth knowing: on an individual account, the App Store shows **your personal legal name** as
the seller, not "Oakmonte".

---

## 4. Reviewer notes (paste-ready)

Where: App Store Connect -> the version -> **App Review Information**. Tick **Sign-in required**
and type the demo account's email and password into the **User name** and **Password** fields
there (never into the notes). Then paste this into **Notes** and fill in the bracketed details:

```
Oakmonte is a store builder for fashion sellers. Each seller gets a themed online store with a
video feed buyers scroll through, with the products from each video linked under it. This app is
the seller's side: run the store, film product videos, answer buyers and handle orders.

DEMO ACCOUNT
The sign-in details above are for a seller account with a finished demo store, products and a
video post. Open "Sign in", then use the email and password fields (below the Apple and
Google buttons).

WHERE THINGS ARE (tabs along the bottom)
- Store: the seller dashboard (products, orders, finance, theme).
- Website: the seller's storefront as buyers see it, including the video feed.
- Create: the camera. Film or photograph a product, edit, then post it to the feed. iOS asks
  for camera and microphone access once; unlike Safari, the app remembers it.
- Messages: chats with buyers, plus Oakmonte Support. Long-press a message or use the menu in
  a chat to report or block someone.
- Profile: the store profile. The menu icon (top right) opens Settings and privacy.

NATIVE FEATURES
- Push notifications for new orders and messages. [Say how to trigger one: for example, "send
  a message from the second account to the demo store" — fill in before submitting.]
- Sign in with Apple uses the native Apple sheet (Face ID).
- Share a video from its share menu to the iOS share sheet, or save it to Photos.
- Swipe in from the left edge to go back.
- [After verifying the signed build: describe passkey sign-in.]

ACCOUNT DELETION
Profile tab > menu icon (top right) > Settings and privacy > Danger zone > Delete account. Type
DELETE and confirm. Please test deletion with a new account (Sign in with Apple takes a few
seconds) rather than the demo account, so the demo store stays available for the rest of the
review.

PAYMENTS
Buyers pay for physical clothing and accessories, delivered by courier, through Paystack
(guideline 3.1.3(e)). Sellers pay nothing in the app; Oakmonte takes a commission on sales.
There are no digital goods or subscriptions. [Pick one before submitting — see the note below.]

Contact: contact@oakmonte.store
```

**Payments line: decide before submitting.** The iOS app loads the **live** site
(oakmonte.store), which uses the live Paystack key. Paystack test mode exists only on the
`sellers-only-test` deploy. Test alternate origins separately from the signed review build and verify their sign-in and association settings. Pick one:

- **(Recommended)** "Completing a purchase charges a real card and is not needed for review. You
  can go through checkout up to the Paystack payment page." Reviewers rarely buy physical goods.
- Or: list one cheap demo product and accept that a reviewer might pay for it (then refund it in
  the Paystack dashboard). Resolve paid orders and owed payouts before deleting the associated seller account.

---

## 5. Demo account plan

**Seller account (the one the reviewer uses)**

1. Use an email inbox you control that isn't your main one (a separate address, or a `+review`
   alias if your mail provider supports it). Keep the email and password in your password
   manager. **Never in this repo, never in a chat.**
2. In the app or on oakmonte.store, sign up with that email (6-digit code), go through seller
   setup, and name the store something obviously demo-like ("Oakmonte Demo Store").
3. **Set a password:** Settings and privacy -> Account -> Password. Reviewers can't receive your
   email codes, so they need email + password on `/sign-in`.
4. Fill the store so nothing looks empty:
   - pick a theme;
   - **3 to 5 products** with real-looking photos, prices and stock;
   - **at least one video post** with products linked to it, so the Website tab's feed has
     something to show;
   - a store location (pickup address) — a business address, not your home;
   - **skip the payout bank account** (the checklist allows skipping). Don't put real bank details
     on a demo account.
5. Tick off the store setup checklist so the dashboard looks finished.

**Second account (buyer), for Messages**

6. From another browser or device, open the demo store's storefront and message the seller, so
   the reviewer's Messages tab has a real conversation in it. A buyer doesn't need a full
   account for this: storefront chat uses an anonymous session. If you want the push test in
   section 4 to work, keep that browser around so you (or the reviewer) can send a fresh
   message.

**Keeping it alive**

- Nothing in the code deletes accounts automatically. The only cron is
  `/api/cron/release-payouts` (`vercel.json`), and the staff back office can't delete users.
  Don't delete it by hand when tidying test accounts. Keep a note somewhere private that the
  "Oakmonte Demo Store" account is the App Review account.
- **Don't place orders on the demo store** until the deletion bug in section 7 is fixed. An order
  makes the account impossible to delete, and a reviewer who tries gets an error.
- The notes ask the reviewer to test deletion on a fresh account. If they delete the demo account
  anyway, rebuild it with steps 1–6 (about 15 minutes) and reply in Resolution Center.

---

## 6. App Store listing basics

| Field                        | Suggestion                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Name** (30 chars max)      | `Oakmonte` if it's free; otherwise `Oakmonte: Sell With Video` (25) or `Oakmonte: Fashion Stores` (24)                                                                                                                                                                                                                                         |
| **Subtitle** (30 chars max)  | `Your fashion store, on video` (28) · `Build a store buyers scroll` (27) · `Sell fashion with video` (23)                                                                                                                                                                                                                                      |
| **Primary category**         | **Business**. The app is the seller's tool: store builder, orders, payouts.                                                                                                                                                                                                                                                                    |
| **Secondary category**       | **Shopping**                                                                                                                                                                                                                                                                                                                                   |
| **Privacy Policy URL**       | https://oakmonte.store/privacy (exists: `src/routes/privacy.tsx`)                                                                                                                                                                                                                                                                              |
| **Terms / EULA**             | https://oakmonte.store/terms exists (`src/routes/terms.tsx`). Either keep Apple's standard EULA or paste a link to it in the App Store description.                                                                                                                                                                                            |
| **Support URL** (required) | Open. Publish `https://oakmonte.store/support` with contact details and a link to the deletion instructions. In-app Support chat and `contact@oakmonte.store` already exist. |
| **Marketing URL** (optional) | https://oakmonte.store                                                                                                                                                                                                                                                                                                                         |
| **Copyright**                | `2026 Oakmonte Multiglobal Limited` once registered. Until then use the name on the developer account.                                                                                                                                                                                                                                         |
| **Export compliance**        | Already answered by `ITSAppUsesNonExemptEncryption = false` in `Info.plist` (HTTPS only), so App Store Connect won't ask.                                                                                                                                                                                                                      |

### Age rating (Apple's 2025 system)

Since 2025 Apple uses 4+, 9+, **13+, 16+** and 18+, and the questionnaire asks about features as
well as content. Honest answers for Oakmonte:

| Question area                                                                                                                | Answer                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Violence, horror, sexual content, nudity, profanity, drugs, alcohol, tobacco, gambling, contests, medical or wellness topics | None                                                                    |
| **User-generated content**                                                                                                   | **Yes** (sellers post videos, photos and listings that others see)      |
| **Messaging and chat**                                                                                                       | **Yes** (buyers and sellers message each other)                         |
| Advertising                                                                                                                  | No                                                                      |
| Unrestricted web access                                                                                                      | No (the app only shows oakmonte.store; it isn't a browser)              |
| Parental controls                                                                                                            | No                                                                      |
| Age assurance                                                                                                                | No (date of birth is self-declared at sign-up; that isn't verification) |

User-generated content plus open messaging between strangers will push the rating up; expect
Apple to work out **13+** or **16+**. You can always pick a higher rating than Apple's. **16+**
matches Oakmonte's own Terms (under 13 not allowed, buying from 16, selling from 18), so
accept 16+ if offered, or raise it to 16+ if Apple works out 13+.

---

## 7. Gaps to close before submitting

Reviewed 2026-12-16. The [native launch audit](../native/LAUNCH-STATUS.md) has owners, console paths and the device checklist.

1. **Done.** [Standalone detection](../src/lib/standalone.ts) treats Capacitor as installed.
2. **Done in code.** The [deletion route](../src/routes/api.account.delete.ts) protects active orders and owed payouts. The [detach migration](../supabase/migrations/20261204120000_account_deletion_keeps_orders.sql) retains orders and payout records and clears the deleted account's links. The application database lists the migration as applied. Exercise deletion with disposable accounts.
3. **Open.** Revoke Sign in with Apple tokens as part of account deletion. The native helper currently signs in with an ID token.
4. **Open.** Clean up retained Supabase and Bunny media and bring actual handling in line with the privacy and deletion pages.
5. **Open.** Add visible reporting for public posts, products and storefronts. Messages already support reports and blocking.
6. **Open.** Give staff a queue to review both message and public content reports.
7. **Done in code. Needs Diadem and an iPhone test.** APNs registration, device storage and the message/order dispatch code are merged. Add or confirm Vercel APNs configuration, then test receipt and tap-through.
8. **Terms done. Privacy open.** The December 12 Terms cover live checkout. Privacy still needs current checkout and location disclosures and the missing processors, including PostHog if enabled. See the [Play privacy-policy gaps](../native/PLAY-STORE.md#24-privacy-policy-gaps-to-close-before-submitting-claude).
9. **Open.** Publish a public Support URL for the listing.
10. **Open.** The authenticated legacy fit route still collects body data. Finalize the flow and privacy disclosures together.
11. **Done.** The [camera usage description](App/App/Info.plist) no longer mentions barcode scanning.
12. **Done for the four flagged types.** The [privacy manifest](App/App/PrivacyInfo.xcprivacy) includes Other Financial Info, Device ID, Product Interaction and Other Data Types. Reconcile final declarations after resolving the fit flow.

Verify Paystack return and an offline cold launch on a signed iPhone build before submitting.
