// Brings a seller's own Instagram post into their store's feed: its photos and
// videos are copied into our storage and it becomes an ordinary post, tagged
// with the products picked for it on /store/instagram.
//
// A post, never a product: an Instagram post has no price, size or stock, so
// there is nothing to list.

import { createHash } from "node:crypto";
import { connectionFor, db, graph, markReconnect } from "./instagram-connection.server";
import { sendProblem } from "./instagram-replies";
import { supabaseAdmin } from "./integrations/my-supabase/client.server";

/** The feed post an Instagram post becomes. Worked out from the two ids, so
 *  bringing the same one over twice can't make a second post, and deleting it
 *  from the feed lets it be brought over again. */
export function feedPostId(storeId: string, mediaId: string): string {
  const h = createHash("sha256").update(`instagram:${storeId}:${mediaId}`).digest("hex");
  // Version 8: a UUID whose bits are the maker's own.
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Which of these Instagram posts are in the store's feed already. */
export async function inFeed(storeId: string, mediaIds: string[]): Promise<Set<string>> {
  if (mediaIds.length === 0) return new Set();
  const byPost = new Map(mediaIds.map((id) => [feedPostId(storeId, id), id]));
  const { data, error } = await supabaseAdmin
    .from("posts")
    .select("id")
    .in("id", [...byPost.keys()]);
  if (error) throw new Error(`instagram feed posts: ${error.message}`);
  return new Set((data ?? []).flatMap((p) => byPost.get(p.id) ?? []));
}

type Media = {
  id: string;
  caption?: string;
  timestamp?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  children?: { data?: Media[] };
};
type Stored = { type: "photo" | "video"; url: string; bytes: number; poster: string | null };

export type AddResult =
  /** `left`: videos in an album that Instagram kept back. */
  { added: boolean; left: number } | "not-connected" | "reconnect" | "gone" | "music" | "too-big";

class TooBig extends Error {}

const MAX_PHOTO_BYTES = 20 * 1024 * 1024;
const MAX_VIDEO_BYTES = 300 * 1024 * 1024;
const PHOTO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

function storage() {
  const env = process.env;
  const zone = env.BUNNY_STORAGE_ZONE_NAME;
  const password = env.BUNNY_STORAGE_PASSWORD;
  const pullZone = env.BUNNY_PULL_ZONE_HOSTNAME;
  const library = env.BUNNY_STREAM_LIBRARY_ID;
  const streamKey = env.BUNNY_STREAM_API_KEY;
  const streamCdn = env.BUNNY_STREAM_CDN_HOSTNAME;
  if (!zone || !password || !pullZone || !library || !streamKey || !streamCdn) {
    throw new Error("instagram feed: Bunny is not configured");
  }
  const endpoint = (env.BUNNY_STORAGE_ENDPOINT ?? "https://storage.bunnycdn.com").replace(
    /\/+$/,
    "",
  );
  return { files: `${endpoint}/${zone}`, password, pullZone, library, streamKey, streamCdn };
}
type Storage = ReturnType<typeof storage>;

/** Fetches from Instagram, refusing what's over the limit. Its links carry
 *  signatures, so they never go in an error. */
async function download(url: string, limit: number, timeout: number): Promise<Response> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  if (!res.ok || !res.body) throw new Error(`instagram file: ${res.status}`);
  if (Number(res.headers.get("content-length") ?? 0) > limit) {
    await res.body.cancel();
    throw new TooBig();
  }
  return res;
}

/** Same folder shape as /api/post-media, so the rest of the app knows it. */
async function storePhoto(to: Storage, url: string, userId: string, name: string) {
  const res = await download(url, MAX_PHOTO_BYTES, 30_000);
  const type = (res.headers.get("content-type") ?? "").split(";")[0];
  const ext = PHOTO_EXT[type];
  if (!ext) throw new Error(`instagram file: unexpected type ${type}`);
  const file = await res.blob();
  if (file.size > MAX_PHOTO_BYTES) throw new TooBig();
  const path = `posts/${userId}/${crypto.randomUUID()}/${name}.${ext}`;
  const put = await fetch(`${to.files}/${path}`, {
    method: "PUT",
    headers: { AccessKey: to.password, "Content-Type": type },
    body: file,
  });
  if (!put.ok) throw new Error(`instagram photo not stored: ${put.status}`);
  return { url: `https://${to.pullZone}/${path}`, bytes: file.size };
}

const videoApi = (to: Storage, path = "") =>
  `https://video.bunnycdn.com/library/${to.library}/videos${path}`;

async function storeVideo(to: Storage, media: Media, userId: string, made: string[]) {
  const source = await download(media.media_url!, MAX_VIDEO_BYTES, 240_000);
  const created = await fetch(videoApi(to), {
    method: "POST",
    headers: { AccessKey: to.streamKey, "Content-Type": "application/json" },
    // Not "<user id>/...": /api/post-video counts those towards its hourly
    // limit, and bringing over a page of videos would then block posting.
    body: JSON.stringify({ title: `instagram/${userId}/${media.id}` }),
  });
  if (!created.ok) {
    await source.body?.cancel();
    throw new Error(`instagram video not created: ${created.status}`);
  }
  const { guid } = (await created.json()) as { guid: string };
  made.push(guid);
  // Straight through, never held in memory.
  const put = await fetch(videoApi(to, `/${guid}`), {
    method: "PUT",
    headers: { AccessKey: to.streamKey, "Content-Type": "application/octet-stream" },
    body: source.body,
    duplex: "half",
  } as RequestInit);
  if (!put.ok) throw new Error(`instagram video not stored: ${put.status}`);
  // Bunny makes its own poster, but Instagram's is the cover the seller chose.
  const poster = media.thumbnail_url
    ? await storePhoto(to, media.thumbnail_url, userId, "thumbnail").catch(() => null)
    : null;
  return {
    // The uploaded file itself, as every post video plays (api.posts.ts).
    url: `https://${to.streamCdn}/${guid}/original`,
    bytes: Number(source.headers.get("content-length") ?? 0),
    poster: poster?.url ?? `https://${to.streamCdn}/${guid}/thumbnail.jpg`,
  };
}

/** Instagram writes "+0000", which not every date parser takes. */
function postedAt(timestamp: string | undefined): string {
  const at = Date.parse((timestamp ?? "").replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return new Date(Number.isNaN(at) ? Date.now() : Math.min(at, Date.now())).toISOString();
}

/** Copies one Instagram post into the store's feed. */
export async function addToFeed(
  storeId: string,
  userId: string,
  mediaId: string,
): Promise<AddResult> {
  const connection = await connectionFor(storeId);
  if (!connection) return "not-connected";
  if ((await inFeed(storeId, [mediaId])).size > 0) return { added: false, left: 0 };

  const fields = "id,media_type,media_url,thumbnail_url";
  const query = new URLSearchParams({
    fields: `${fields},caption,timestamp,children{${fields}}`,
  });
  const found = await graph(connection.token, `/${mediaId}?${query}`);
  if (!found.ok) {
    if (sendProblem(found.status, found.error) === "reconnect") {
      await markReconnect(storeId);
      return "reconnect";
    }
    // 100: no such post, or not one this connection can see.
    if (found.error?.code === 100) return "gone";
    throw new Error(`instagram post: ${found.status} ${found.error?.code ?? ""}`);
  }
  const media = found.body as Media;
  const all = media.media_type === "CAROUSEL_ALBUM" ? (media.children?.data ?? []) : [media];
  const items = all.filter((m) => m.media_url);
  if (items.length === 0) return "music";

  const to = storage();
  const videos: string[] = [];
  const undo = () =>
    Promise.allSettled(
      videos.map((id) =>
        fetch(videoApi(to, `/${id}`), { method: "DELETE", headers: { AccessKey: to.streamKey } }),
      ),
    );
  try {
    const stored: Stored[] = [];
    for (const [i, item] of items.entries()) {
      stored.push(
        item.media_type === "VIDEO"
          ? { type: "video", ...(await storeVideo(to, item, userId, videos)) }
          : {
              type: "photo",
              poster: null,
              ...(await storePhoto(to, item.media_url!, userId, `media-${i}`)),
            },
      );
    }
    const added = await savePost(storeId, userId, mediaId, media, stored);
    if (!added) await undo();
    return { added, left: all.length - items.length };
  } catch (err) {
    await undo();
    if (err instanceof TooBig) return "too-big";
    throw err;
  }
}

/** False when another request got there first. */
async function savePost(
  storeId: string,
  userId: string,
  mediaId: string,
  media: Media,
  stored: Stored[],
): Promise<boolean> {
  const id = feedPostId(storeId, mediaId);
  const cover = stored[0];
  const { error } = await supabaseAdmin.from("posts").insert({
    id,
    user_id: userId,
    store_id: storeId,
    media_url: cover.url,
    media_type: cover.type,
    thumbnail_url: cover.poster,
    media_bytes: stored.reduce((n, s) => n + s.bytes, 0),
    caption: media.caption?.trim() || null,
    visibility: "public",
    status: "published",
    // When it was posted on Instagram, so old posts don't bury newer ones.
    created_at: postedAt(media.timestamp),
  });
  if (error?.code === "23505") return false;
  if (error) throw new Error(`instagram feed post: ${error.message}`);

  const { error: mediaError } = await supabaseAdmin.from("post_media").insert(
    stored.map((s, position) => ({
      post_id: id,
      position,
      media_url: s.url,
      media_type: s.type,
      thumbnail_url: s.poster,
    })),
  );
  if (mediaError) {
    // Without these it would show only its cover.
    await supabaseAdmin.from("posts").delete().eq("id", id);
    throw new Error(`instagram feed media: ${mediaError.message}`);
  }

  // setPostProducts only saves this store's own products.
  const { data: picked, error: pickedError } = await db
    .from("instagram_post_products")
    .select("product_id")
    .eq("store_id", storeId)
    .eq("media_id", mediaId);
  const tags = ((picked ?? []) as { product_id: string }[]).map(({ product_id }) => ({
    post_id: id,
    product_id,
  }));
  const tagError =
    pickedError ??
    (tags.length > 0 ? (await supabaseAdmin.from("post_product_tags").insert(tags)).error : null);
  // The post is in the feed either way; products can be linked there too.
  if (tagError) console.error("instagram feed post not tagged:", tagError.message);
  return true;
}
