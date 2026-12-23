// Instagram auto-replies: a comment asking about a product ("price?") gets the
// product's link in the commenter's DMs. The rules live here; talking to Meta
// and the database is instagram-replies.server.ts.

/** What people write under a post they want to buy from. "hm" is "how much". */
export const DEFAULT_KEYWORDS = [
  "price",
  "how much",
  "hm",
  "cost",
  "available",
  "link",
  "interested",
];
export const DEFAULT_OPENING = "Hi! Thanks for your comment. Here's the link:";

export const MAX_KEYWORDS = 20;
export const MAX_KEYWORD_LENGTH = 30;
export const MAX_OPENING_LENGTH = 200;
/** Products one post can answer with. */
export const MAX_POST_PRODUCTS = 5;
/** Instagram's limit on a text message. */
const MAX_MESSAGE_BYTES = 1000;

export type ReplySettings = {
  connected: boolean;
  enabled: boolean;
  /** Instagram refused the connection: it has to be made again. */
  needsReconnect: boolean;
  keywords: string[];
  opening: string;
  /** Replies sent in the last 30 days. */
  sent: number;
};

export type ReplyProduct = {
  id: string;
  title: string;
  price: number | null;
  image: string | null;
};

export type InstagramPost = {
  id: string;
  caption: string;
  image: string | null;
  products: ReplyProduct[];
  /** Already brought into the store's feed. */
  inFeed: boolean;
  /** False when Instagram won't hand the video over: it keeps back any that
   *  use music from its own library, even from the person who posted it. */
  shareable: boolean;
};

/** Lower case, no accents, words separated by single spaces. */
function words(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Whether a comment has one of the words in it, as a whole word: "price?" and
 *  "PRICE pls" do, "priceless" doesn't. "howmuch" counts as "how much". */
export function asksAboutProduct(comment: string, keywords: string[]): boolean {
  const text = ` ${words(comment)} `;
  return keywords.some((k) => {
    const word = words(k);
    return !!word && (text.includes(` ${word} `) || text.includes(` ${word.replaceAll(" ", "")} `));
  });
}

/** The words a seller saved, tidied; null when that isn't a list of words. */
export function cleanKeywords(input: unknown): string[] | null {
  if (!Array.isArray(input) || input.length > 100) return null;
  const kept = new Map<string, string>();
  for (const k of input) {
    if (typeof k !== "string") return null;
    const key = words(k);
    if (key && key.length <= MAX_KEYWORD_LENGTH && !kept.has(key)) kept.set(key, key);
  }
  return [...kept.values()].slice(0, MAX_KEYWORDS);
}

const bytes = (s: string) => new TextEncoder().encode(s).length;
const short = (s: string, max: number) => {
  const chars = [...s.trim()];
  return chars.length <= max
    ? chars.join("")
    : `${chars
        .slice(0, max - 1)
        .join("")
        .trimEnd()}…`;
};

/** The message a commenter gets. */
export function replyText({
  opening,
  products,
  storeName,
  storeUrl,
}: {
  opening: string;
  products: { title: string; price: number | null; url: string }[];
  storeName: string;
  storeUrl: string;
}): string {
  const lead = opening.trim() || DEFAULT_OPENING;
  const items = products.slice(0, MAX_POST_PRODUCTS).map((p) => {
    const price = p.price && p.price > 0 ? ` · ₦${p.price.toLocaleString("en-NG")}` : "";
    return `${short(p.title, 80)}${price}\n${p.url}`;
  });
  // Fewer products rather than a message Instagram refuses.
  while (items.length > 0) {
    const text = [lead, ...items].join("\n\n");
    if (bytes(text) <= MAX_MESSAGE_BYTES) return text;
    items.pop();
  }
  return `${lead}\n\n${short(storeName, 80)}\n${storeUrl}`;
}

export type IncomingComment = {
  accountId: string;
  commentId: string;
  mediaId: string;
  personId: string;
  text: string;
};

const id = (v: unknown): string | null =>
  typeof v === "string" && /^[\w-]{1,120}$/.test(v)
    ? v
    : typeof v === "number" && Number.isSafeInteger(v)
      ? String(v)
      : null;

/** The comments in one webhook delivery that a person left for the account:
 *  not the seller's own, and nothing without words. Meta's two docs name the
 *  comment's id differently, so either is read. */
export function commentsIn(payload: unknown): IncomingComment[] {
  const body = payload as { object?: unknown; entry?: unknown } | null;
  if (body?.object !== "instagram" || !Array.isArray(body.entry)) return [];
  const found: IncomingComment[] = [];
  for (const entry of body.entry as { id?: unknown; changes?: unknown }[]) {
    const accountId = id(entry?.id);
    if (!accountId || !Array.isArray(entry.changes)) continue;
    for (const change of entry.changes as { field?: unknown; value?: unknown }[]) {
      if (change?.field !== "comments") continue;
      const v = (change.value ?? {}) as {
        id?: unknown;
        comment_id?: unknown;
        text?: unknown;
        from?: { id?: unknown };
        media?: { id?: unknown };
      };
      const commentId = id(v.comment_id) ?? id(v.id);
      const mediaId = id(v.media?.id);
      const personId = id(v.from?.id);
      if (!commentId || !mediaId || !personId || typeof v.text !== "string") continue;
      if (personId === accountId || !v.text.trim()) continue;
      found.push({ accountId, commentId, mediaId, personId, text: v.text });
    }
  }
  return found;
}

/** What to do about a send Meta refused.
 *  retry: a busy or failing moment, or our own limit; Meta delivers it again.
 *  reconnect: the seller's connection or its permissions are gone. The same
 *  codes with a subcode are about this one person (they don't take messages,
 *  the comment is too old), so they're dropped instead.
 *  drop: it will never go (comment deleted, already answered, too old). */
export function sendProblem(
  status: number,
  error: { code?: unknown; error_subcode?: unknown; is_transient?: unknown } | null | undefined,
): "retry" | "reconnect" | "drop" {
  const code = Number(error?.code);
  if (error?.is_transient === true || status === 429 || status >= 500) return "retry";
  if ([1, 2, 4, 17, 32, 613].includes(code)) return "retry";
  if (code === 190) return "reconnect";
  if ((code === 10 || (code >= 200 && code <= 299)) && !error?.error_subcode) return "reconnect";
  return "drop";
}
