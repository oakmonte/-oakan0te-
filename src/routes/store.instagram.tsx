import { useCallback, useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Check, ImageOff, Plus, X } from "lucide-react";
import { toast } from "sonner";
import type { TaggedProduct } from "@/components/feed/PostFeed";
import { LinkProductsSheet } from "@/components/feed/LinkProductsSheet";
import { DesktopPanel } from "@/components/store/DesktopPanel";
import { useActiveStore } from "@/hooks/use-own-store";
import { authedFetch } from "@/lib/authed-fetch";
import {
  MAX_KEYWORD_LENGTH,
  MAX_KEYWORDS,
  MAX_OPENING_LENGTH,
  MAX_POST_PRODUCTS,
  replyText,
  type InstagramPost,
  type ReplySettings,
} from "@/lib/instagram-replies";
import { openSignInBrowser } from "@/lib/native/oauth";
import { isNativeApp } from "@/lib/native/platform";
import { shortProductUrl } from "@/lib/product-link";
import { storefrontUrl } from "@/lib/store-host";

// Instagram: a comment asking about a product gets its link in the commenter's
// DMs (lib/instagram-replies.ts), and posts can be brought into the store's
// feed (lib/instagram-feed.server.ts).
export const Route = createFileRoute("/store/instagram")({
  validateSearch: (search: Record<string, unknown>): { connected?: true; error?: string } => ({
    ...(search.connected === true ? { connected: true as const } : {}),
    ...(typeof search.error === "string" ? { error: search.error.slice(0, 200) } : {}),
  }),
  component: InstagramRepliesPage,
});

async function send<T>(url: string, init?: { method: string; body: unknown }): Promise<T> {
  const res = await authedFetch(
    url,
    init && {
      method: init.method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(init.body),
    },
  );
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? "Something went wrong. Try again.", { cause: res.status });
  }
  return data;
}
const said = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong.");

const CARD = "sd-step-card p-5";
const PRIMARY =
  "h-12 w-full rounded-full bg-sd-accent text-[15px] font-semibold text-sd-on-accent oak-motion-control active:scale-[0.98] active:bg-sd-accent-pressed disabled:opacity-50";

function InstagramRepliesPage() {
  const { store, storeId } = useActiveStore();
  const { error: connectError } = Route.useSearch();
  const [settings, setSettings] = useState<ReplySettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [connecting, setConnecting] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setSettings(await send<ReplySettings>("/api/store/instagram"));
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    if (!storeId) return;
    setSettings(null);
    void load();
  }, [storeId, load]);

  async function connect() {
    if (!storeId) return;
    setConnecting(true);
    try {
      const { url } = await send<{ url: string }>("/api/instagram/connect", {
        method: "POST",
        body: { storeId, app: isNativeApp() },
      });
      if (!isNativeApp()) {
        window.location.href = url;
        return;
      }
      // The app can't leave itself: approve in the phone's browser, which
      // comes back here (connect.$provider.tsx).
      await openSignInBrowser(url);
      await load();
    } catch (err) {
      toast.error(said(err));
    }
    setConnecting(false);
  }

  return (
    <DesktopPanel>
      <div className="flex flex-col gap-6 px-4 py-6 font-normal md:px-0 md:pt-0">
        <div>
          <h1 className="text-lg font-semibold text-sd-ink">Instagram</h1>
          <p className="mt-1 text-sm leading-relaxed text-sd-ink-muted">
            When someone comments something like &ldquo;price?&rdquo; on your Instagram post, we
            message them the product&apos;s link straight away. You can also bring your posts into
            your store&apos;s feed.
          </p>
        </div>

        {failed ? (
          <div className={`${CARD} flex items-center justify-between gap-3`}>
            <p className="text-[14px] text-sd-ink">Couldn&apos;t load your Instagram settings.</p>
            <button
              type="button"
              onClick={() => void load()}
              className="h-11 shrink-0 rounded-full bg-sd-soft px-4 text-[13.5px] font-semibold text-sd-ink"
            >
              Try again
            </button>
          </div>
        ) : !settings ? (
          <div className="sd-skeleton h-40 rounded-2xl" />
        ) : (
          <>
            {(!settings.connected || settings.needsReconnect || connectError) && (
              <section className={CARD}>
                <h2 className="text-[16px] font-semibold text-sd-ink">
                  {settings.needsReconnect
                    ? "Instagram needs connecting again"
                    : settings.connected
                      ? "Instagram didn't connect"
                      : "Connect your Instagram"}
                </h2>
                <p className="mt-1 text-[14px] leading-snug text-sd-ink-muted">
                  {settings.needsReconnect
                    ? "Instagram stopped accepting our connection, so replies aren't going out."
                    : "It has to be a public Business or Creator account. You can switch to one for free in Instagram's settings."}
                </p>
                {connectError && (
                  <p role="alert" className="mt-2 text-[14px] text-sd-danger-ink">
                    That didn&apos;t work: {connectError}
                  </p>
                )}
                <button
                  type="button"
                  disabled={connecting}
                  onClick={() => void connect()}
                  className={`${PRIMARY} mt-4`}
                >
                  {connecting
                    ? "Opening Instagram…"
                    : settings.connected
                      ? "Connect again"
                      : "Connect Instagram"}
                </button>
              </section>
            )}
            {settings.connected && store && (
              <>
                <ReplyForm
                  key={store.id}
                  settings={settings}
                  onSaved={setSettings}
                  storeName={store.brand_name || store.store_username}
                  storeUrl={storefrontUrl(store.store_username)}
                />
                {!settings.needsReconnect && <Posts key={`posts-${store.id}`} />}
              </>
            )}
          </>
        )}
      </div>
    </DesktopPanel>
  );
}

function ReplyForm({
  settings,
  onSaved,
  storeName,
  storeUrl,
}: {
  settings: ReplySettings;
  onSaved: (next: ReplySettings) => void;
  storeName: string;
  storeUrl: string;
}) {
  const [keywords, setKeywords] = useState(settings.keywords);
  const [opening, setOpening] = useState(settings.opening);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const changed =
    opening.trim() !== settings.opening || keywords.join("\n") !== settings.keywords.join("\n");

  function addWord() {
    const word = draft.trim().toLowerCase().replace(/\s+/g, " ");
    if (word && !keywords.includes(word)) setKeywords([...keywords, word]);
    setDraft("");
  }

  async function save(enabled: boolean) {
    setSaving(true);
    try {
      const next = await send<ReplySettings>("/api/store/instagram", {
        method: "PUT",
        body: { enabled, keywords, opening },
      });
      setKeywords(next.keywords);
      setOpening(next.opening);
      onSaved(next);
      toast(
        enabled === settings.enabled ? "Saved" : enabled ? "Replies are on" : "Replies are off",
      );
    } catch (err) {
      toast.error(said(err));
    }
    setSaving(false);
  }

  const example = replyText({
    opening,
    storeName,
    storeUrl,
    products: [
      {
        title: "Your product",
        price: 25000,
        url: shortProductUrl(storeUrl, "1a2b3c4d", "p"),
      },
    ],
  });

  return (
    <>
      <section className={`${CARD} flex items-center justify-between gap-4`}>
        <div>
          <h2 className="text-[16px] font-semibold text-sd-ink">
            {settings.enabled ? "Replies are on" : "Replies are off"}
          </h2>
          <p className="mt-0.5 text-[13px] text-sd-ink-muted">
            {settings.sent === 1
              ? "1 reply sent in the last 30 days"
              : `${settings.sent} replies sent in the last 30 days`}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.enabled}
          aria-label="Instagram replies"
          disabled={saving || keywords.length === 0}
          onClick={() => void save(!settings.enabled)}
          className={`relative h-8 w-[52px] shrink-0 rounded-full transition-colors duration-200 before:absolute before:-inset-2 before:content-[''] disabled:opacity-50 ${
            settings.enabled ? "bg-sd-accent" : "bg-sd-line"
          }`}
        >
          <span
            className={`absolute left-1 top-1 h-6 w-6 rounded-full bg-white shadow transition-transform duration-200 ${
              settings.enabled ? "translate-x-5" : ""
            }`}
          />
        </button>
      </section>

      <section className={CARD}>
        <h2 className="text-[16px] font-semibold text-sd-ink">Reply when a comment says</h2>
        <ul className="mt-3 flex flex-wrap gap-2">
          {keywords.map((word) => (
            <li key={word}>
              <button
                type="button"
                aria-label={`Remove "${word}"`}
                onClick={() => setKeywords(keywords.filter((k) => k !== word))}
                className="flex h-11 items-center gap-1.5 rounded-full bg-sd-soft pl-4 pr-3 text-[14px] font-medium text-sd-ink"
              >
                {word}
                <X size={14} className="text-sd-ink-muted" />
              </button>
            </li>
          ))}
        </ul>
        {keywords.length < MAX_KEYWORDS && (
          <form
            className="mt-3 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              addWord();
            }}
          >
            <input
              value={draft}
              maxLength={MAX_KEYWORD_LENGTH}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Add a word"
              aria-label="Add a word"
              className="h-12 min-w-0 flex-1 rounded-full border border-sd-line bg-sd-surface px-4 text-[16px] text-sd-ink outline-none placeholder:text-sd-ink-muted focus:border-sd-ink"
            />
            <button
              type="submit"
              aria-label="Add this word"
              disabled={!draft.trim()}
              className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-sd-soft text-sd-ink disabled:opacity-50"
            >
              <Plus size={20} />
            </button>
          </form>
        )}
      </section>

      <section className={CARD}>
        <label htmlFor="ig-opening" className="text-[16px] font-semibold text-sd-ink">
          Start the message with
        </label>
        <textarea
          id="ig-opening"
          rows={2}
          value={opening}
          maxLength={MAX_OPENING_LENGTH}
          onChange={(e) => setOpening(e.target.value)}
          className="mt-3 w-full resize-none rounded-2xl border border-sd-line bg-sd-surface px-4 py-3 text-[16px] leading-snug text-sd-ink outline-none focus:border-sd-ink"
        />
        <p className="mb-1.5 mt-3 text-[13px] text-sd-ink-muted">What they&apos;ll get</p>
        <p className="w-fit max-w-full whitespace-pre-line break-words rounded-[20px] rounded-bl-md bg-sd-soft px-4 py-3 text-[14.5px] leading-snug text-sd-ink">
          {example}
        </p>
      </section>

      {changed && (
        <button
          type="button"
          disabled={saving || keywords.length === 0}
          onClick={() => void save(settings.enabled)}
          className={PRIMARY}
        >
          {saving ? "Saving…" : keywords.length === 0 ? "Keep at least one word" : "Save"}
        </button>
      )}
    </>
  );
}

type PostsPage = { username: string | null; posts: InstagramPost[]; next: string | null };

const problemText = (n: number, why: string) =>
  `${n === 1 ? "1 post" : `${n} posts`} not added: ${why}`;

function Posts() {
  const [page, setPage] = useState<PostsPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [picked, setPicked] = useState<TaggedProduct[]>([]);
  // Picking posts for the feed: null when not picking.
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [adding, setAdding] = useState<{ at: number; of: number } | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const alive = useRef(true);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const first = await send<PostsPage>("/api/store/instagram/posts");
      if (alive.current) setPage(first);
    } catch {
      if (alive.current) setFailed(true);
    }
  }, []);
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  async function more() {
    if (!page?.next) return;
    setLoadingMore(true);
    try {
      const older = await send<PostsPage>(
        `/api/store/instagram/posts?after=${encodeURIComponent(page.next)}`,
      );
      setPage((p) => p && { ...p, posts: [...p.posts, ...older.posts], next: older.next });
    } catch (err) {
      toast.error(said(err));
    }
    setLoadingMore(false);
  }

  // One request per post, so a big pick can't outlast a request, and what's
  // already across stays if the page is closed halfway.
  async function addToFeed() {
    if (!chosen?.length) return;
    setNotes([]);
    let added = 0;
    let left = 0;
    const missed = new Map<string, number>();
    const again: string[] = [];
    for (const [i, postId] of chosen.entries()) {
      if (!alive.current) return;
      setAdding({ at: i + 1, of: chosen.length });
      try {
        const done = await send<{ left: number }>("/api/store/instagram/posts", {
          method: "POST",
          body: { postId },
        });
        added++;
        left += done.left;
        setPage(
          (p) =>
            p && {
              ...p,
              posts: p.posts.map((x) => (x.id === postId ? { ...x, inFeed: true } : x)),
            },
        );
      } catch (err) {
        missed.set(said(err), (missed.get(said(err)) ?? 0) + 1);
        // A 4xx is Instagram's last word on that post; anything else is worth
        // another go, so it stays picked.
        const status = err instanceof Error ? Number(err.cause ?? 0) : 0;
        if (status < 400 || status >= 500) again.push(postId);
      }
    }
    if (!alive.current) return;
    setNotes([
      ...[...missed].map(([why, n]) => problemText(n, why)),
      ...(left > 0
        ? [
            `${left === 1 ? "1 video" : `${left} videos`} inside an album didn't come: Instagram doesn't share videos that use its music.`,
          ]
        : []),
    ]);
    if (added > 0)
      toast(added === 1 ? "1 post is in your feed" : `${added} posts are in your feed`);
    setAdding(null);
    setChosen(again.length > 0 ? again : null);
  }

  function choose(next: TaggedProduct[]) {
    if (next.length > MAX_POST_PRODUCTS) {
      toast(`One post can link up to ${MAX_POST_PRODUCTS} products.`);
      return;
    }
    setPicked(next);
  }

  async function close() {
    const post = page?.posts.find((p) => p.id === openId);
    setOpenId(null);
    if (!post) return;
    const before = post.products;
    const ids = picked.map((p) => p.id);
    if (ids.join() === before.map((p) => p.id).join()) return;
    const show = (products: InstagramPost["products"]) =>
      setPage(
        (p) =>
          p && { ...p, posts: p.posts.map((x) => (x.id === post.id ? { ...x, products } : x)) },
      );
    show(picked);
    try {
      await send("/api/store/instagram/posts", {
        method: "PUT",
        body: { postId: post.id, productIds: ids },
      });
    } catch (err) {
      show(before);
      toast.error(said(err));
    }
  }

  return (
    <section>
      <h2 className="text-[16px] font-semibold text-sd-ink">
        Your posts{page?.username ? ` · @${page.username}` : ""}
      </h2>
      <p className="mt-1 text-[14px] leading-snug text-sd-ink-muted">
        {chosen
          ? "Tap the posts to add. Any products you picked for a post come with it."
          : "Tap a post and pick what it's selling. A post with nothing picked sends your store's link."}
      </p>
      {page && page.posts.length > 0 && (
        <div
          className={
            chosen
              ? "sticky top-14 z-20 -mx-4 flex gap-2 bg-sd-bg px-4 py-3 md:mx-0 md:px-0"
              : "py-3"
          }
        >
          {chosen ? (
            <>
              <button
                type="button"
                disabled={!!adding || chosen.length === 0}
                onClick={() => void addToFeed()}
                className={`${PRIMARY} min-w-0 flex-1`}
              >
                {adding
                  ? `Adding ${adding.at} of ${adding.of}…`
                  : chosen.length === 0
                    ? "Pick posts to add"
                    : chosen.length === 1
                      ? "Add 1 post"
                      : `Add ${chosen.length} posts`}
              </button>
              {!adding && (
                <button
                  type="button"
                  onClick={() => {
                    setChosen(null);
                    setNotes([]);
                  }}
                  className="h-12 shrink-0 rounded-full bg-sd-soft px-5 text-[14.5px] font-semibold text-sd-ink"
                >
                  Cancel
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                setNotes([]);
                setChosen([]);
              }}
              className="h-12 w-full rounded-full border border-sd-line text-[14.5px] font-semibold text-sd-ink md:w-auto md:px-6"
            >
              Add posts to my feed
            </button>
          )}
        </div>
      )}
      {chosen && !adding && page?.posts.some((p) => !p.shareable && !p.inFeed) && (
        <p className="pb-3 text-[13px] leading-snug text-sd-ink-muted">
          Instagram doesn&apos;t share videos that use its music. For those, upload the video to
          your feed yourself.
        </p>
      )}
      {adding && (
        <p className="pb-3 text-[13px] text-sd-ink-muted">
          Keep this page open. Videos can take a minute each.
        </p>
      )}
      {notes.length > 0 && (
        <ul role="alert" className="space-y-1 pb-3 text-[14px] leading-snug text-sd-danger-ink">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
      {failed ? (
        <button
          type="button"
          onClick={() => void load()}
          className="mt-3 h-11 rounded-full bg-sd-soft px-4 text-[14px] font-semibold text-sd-ink"
        >
          Couldn&apos;t load your posts. Try again
        </button>
      ) : !page ? (
        <div className="sd-skeleton mt-3 h-64 rounded-2xl" />
      ) : page.posts.length === 0 ? (
        <p className="mt-3 text-[14px] text-sd-ink">Nothing posted on this account yet.</p>
      ) : (
        <>
          <ul className="grid grid-cols-3 gap-1.5 md:grid-cols-6">
            {page.posts.map((post) => (
              <li key={post.id}>
                <PostTile
                  post={post}
                  picking={chosen !== null}
                  picked={!!chosen?.includes(post.id)}
                  busy={!!adding}
                  onTap={() => {
                    if (chosen) {
                      setChosen(
                        chosen.includes(post.id)
                          ? chosen.filter((id) => id !== post.id)
                          : [...chosen, post.id],
                      );
                      return;
                    }
                    setPicked(post.products);
                    setOpenId(post.id);
                  }}
                />
              </li>
            ))}
          </ul>
          {page.next && (
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void more()}
              className="mt-3 h-12 w-full rounded-full border border-sd-line text-[14.5px] font-semibold text-sd-ink disabled:opacity-50"
            >
              {loadingMore ? "Loading…" : "Older posts"}
            </button>
          )}
        </>
      )}
      <LinkProductsSheet
        open={openId !== null}
        onClose={() => void close()}
        postId={null}
        linked={picked}
        onChange={choose}
      />
    </section>
  );
}

function PostTile({
  post,
  picking,
  picked,
  busy,
  onTap,
}: {
  post: InstagramPost;
  /** Choosing posts for the feed, rather than a post's products. */
  picking: boolean;
  picked: boolean;
  busy: boolean;
  onTap: () => void;
}) {
  const unavailable = picking && (post.inFeed || !post.shareable);
  const label = !picking
    ? post.products.length === 0
      ? "Pick products"
      : post.products.length === 1
        ? post.products[0].title
        : `${post.products.length} products`
    : post.inFeed
      ? "In your feed"
      : !post.shareable
        ? "Instagram music"
        : picked
          ? "Picked"
          : "Add";
  return (
    <button
      type="button"
      aria-pressed={picking ? picked : undefined}
      disabled={busy || unavailable}
      onClick={onTap}
      className="block w-full text-left"
    >
      <span
        className={`relative block aspect-[4/5] overflow-hidden rounded-xl bg-sd-soft ${
          picked ? "ring-2 ring-sd-accent ring-offset-2 ring-offset-sd-bg" : ""
        }`}
      >
        {post.image ? (
          <img
            src={post.image}
            alt={post.caption || "Instagram post"}
            loading="lazy"
            className={`h-full w-full object-cover ${unavailable ? "opacity-40" : ""}`}
          />
        ) : (
          <ImageOff
            size={22}
            aria-label={post.caption || "Instagram post"}
            className="absolute inset-0 m-auto text-sd-ink-muted"
          />
        )}
        {picked && (
          <span className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full bg-sd-accent text-sd-on-accent">
            <Check size={15} strokeWidth={3} />
          </span>
        )}
      </span>
      <span
        className={`mt-1 block truncate pb-1.5 text-[12.5px] ${
          picked || (!picking && post.products.length > 0)
            ? "font-semibold text-sd-ink"
            : "text-sd-ink-muted"
        }`}
      >
        {label}
      </span>
    </button>
  );
}
