/** Features parked to keep Oakmonte simple for now -- built and working, just
 *  hidden. Flip a switch to `true` to bring that feature back; nothing else
 *  needs to change. */

/** "Oakmonte Manufacturers" on the front page ("Meet the makers") and in its
 *  list of what sellers get. Off 2027-01-02: there are no makers to meet yet. */
export const MANUFACTURERS_ENABLED: boolean = false;

/** The Wardrobe tab on profiles (shown as "Gallery" on Artist stores), backed
 *  by `store_pieces` and /create/store-piece. */
export const WARDROBE_ENABLED = false;

/** "Save for offline" in a post's share sheet and the /offline-videos page
 *  behind it (lib/offline-videos.ts). Parked: storefront buyers get "Save
 *  video" (watermarked, to their gallery) instead. */
export const OFFLINE_VIDEOS_ENABLED = false;

/** The Identifiers card (SKU and barcodes) on every inventory page -- a plain
 *  product and each variant alike. Parked to keep listing simple; existing
 *  SKUs and barcodes are kept and still saved, just not shown. */
export const IDENTIFIERS_ENABLED = false;

/** "Make offer" on the product page and a product tile's menu: the buyer names
 *  a price, the seller accepts or counters in Messages -> Offers, and checkout
 *  charges the agreed price (lib/offers.server.ts). */
export const OFFERS_ENABLED = true;

/** The row of round faces at the top of Messages (recent people, an online
 *  dot), the "stories"-style rail. Parked 2026-12-06 (Diadem: "we're not
 *  doing stories"); the chat list below works the same without it. */
export const MESSAGES_PEOPLE_RAIL_ENABLED = false;

/** The search button on a profile's top bar and the inline search box it
 *  opens. Parked 2026-12-09 (Diadem). */
export const PROFILE_SEARCH_ENABLED = false;

/** "Instagram replies" in the store menu: a comment asking the price on a
 *  seller's Instagram post gets the product's link in their DMs
 *  (lib/instagram-replies.ts). Off until Meta approves the app for sellers'
 *  accounts -- before that only our own test accounts can connect. The page is
 *  at /store/instagram either way; POSTPONED.md has what Meta needs. */
export const INSTAGRAM_REPLIES_ENABLED = false;

/** Connecting Bumpa with an API key on the import page. Off: Bumpa's names for
 *  a product's fields were never checked against a real account, so the import
 *  worker only does a practice run and adds nothing (its
 *  DEFAULT_TO_DRY_RUN). Until then sellers upload the file Bumpa exports. */
export const BUMPA_API_IMPORT_ENABLED: boolean = false;

/** A small note under a chat message from the other side that steers the
 *  sale off Oakmonte ("pay me directly", "check my bio"): "Payments made
 *  outside Oakmonte aren't protected." Same check the server flags with
 *  (lib/chat/off-platform.ts), run in the browser; nothing is sent. Off until
 *  the Signals tab has shown how often it would fire. */
export const OFF_PLATFORM_WARNING = false;
