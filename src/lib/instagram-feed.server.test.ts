import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { addToFeed, feedPostId, inFeed } from "./instagram-feed.server";

// Bringing an Instagram post into the feed, against a pretend Instagram, a
// pretend database and pretend storage. Nothing here reaches a real one.
const STORE = "a1000000-0000-4000-8000-000000000000";
const USER = "c1000000-0000-4000-8000-000000000000";
const PRODUCT = "b1000000-0000-4000-8000-000000000000";
const MEDIA = "18000000000000077";
const CDN = "https://scontent.cdninstagram.test";

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let media: () => Response;
let stored: string[];
let removed: string[];
let videoPut: number;
let videoSize: string;

const json = (body: unknown, status = 200) => Response.json(body, { status });
const pretend = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  if (url.hostname === "graph.facebook.com") return media();
  if (url.origin === CDN) {
    const video = url.pathname.endsWith(".mp4");
    return new Response("bytes", {
      headers: {
        "content-type": video ? "video/mp4" : "image/jpeg",
        "content-length": video ? videoSize : "5",
      },
    });
  }
  if (url.hostname === "video.bunnycdn.com") {
    if (method === "POST") return json({ guid: `video-${stored.length}` });
    if (method === "DELETE") {
      removed.push(url.pathname);
      return json({});
    }
    stored.push("video");
    return json({}, videoPut);
  }
  if (url.hostname === "storage.test") {
    stored.push(url.pathname);
    return new Response(null, { status: 201 });
  }
  const name = url.pathname.split("/").pop()!;
  const rows = (tables[name] ??= []);
  if (method === "POST") {
    const sent = JSON.parse(String(init?.body)) as Row | Row[];
    const add = Array.isArray(sent) ? sent : [sent];
    if (name === "posts" && add.some((a) => rows.some((r) => r.id === a.id))) {
      return json({ code: "23505", message: "duplicate" }, 409);
    }
    rows.push(...add);
    return new Response(null, { status: 201 });
  }
  return json(
    rows.filter((r) =>
      [...url.searchParams].every(([k, v]) => {
        if (v.startsWith("eq.")) return String(r[k]) === v.slice(3);
        if (v.startsWith("in.")) return v.includes(String(r[k]));
        return true;
      }),
    ),
  );
}) as typeof fetch;

const ENV = {
  BUNNY_STORAGE_ZONE_NAME: "zone",
  BUNNY_STORAGE_PASSWORD: "test",
  BUNNY_STORAGE_ENDPOINT: "https://storage.test",
  BUNNY_PULL_ZONE_HOSTNAME: "cdn.test",
  BUNNY_STREAM_LIBRARY_ID: "1",
  BUNNY_STREAM_API_KEY: "test",
  BUNNY_STREAM_CDN_HOSTNAME: "stream.test",
};
const before = { ...process.env };
const realFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = pretend;
  Object.assign(process.env, ENV);
  process.env.MY_SUPABASE_SERVICE_ROLE_KEY ??= "test-key";
});
afterAll(() => {
  globalThis.fetch = realFetch;
  for (const k of [...Object.keys(ENV), "MY_SUPABASE_SERVICE_ROLE_KEY"]) {
    if (before[k] === undefined) delete process.env[k];
    else process.env[k] = before[k];
  }
});
beforeEach(() => {
  stored = [];
  removed = [];
  videoPut = 200;
  videoSize = "5";
  tables = {
    store_credentials: [
      { store_id: STORE, instagram_user_id: "1", instagram_access_token: "token" },
    ],
    instagram_post_products: [{ store_id: STORE, media_id: MEDIA, product_id: PRODUCT }],
  };
});

const video = (id: string, over: Row = {}) => ({
  id,
  media_type: "VIDEO",
  media_url: `${CDN}/${id}.mp4`,
  thumbnail_url: `${CDN}/${id}.jpg`,
  ...over,
});

test("a video becomes one post: its caption, date, cover and products", async () => {
  media = () =>
    json(video(MEDIA, { caption: " New slides ", timestamp: "2026-11-02T10:00:00+0000" }));
  expect(await addToFeed(STORE, USER, MEDIA)).toEqual({ added: true, left: 0 });
  const id = feedPostId(STORE, MEDIA);
  expect(tables.posts).toHaveLength(1);
  expect(tables.posts[0]).toMatchObject({
    id,
    user_id: USER,
    store_id: STORE,
    media_type: "video",
    media_url: "https://stream.test/video-0/original",
    caption: "New slides",
    status: "published",
    created_at: "2026-11-02T10:00:00.000Z",
  });
  expect(tables.posts[0].thumbnail_url).toMatch(
    new RegExp(`^https://cdn\\.test/posts/${USER}/[0-9a-f-]{36}/thumbnail\\.jpg$`),
  );
  expect(tables.post_media).toMatchObject([{ post_id: id, position: 0, media_type: "video" }]);
  expect(tables.post_product_tags).toEqual([{ post_id: id, product_id: PRODUCT }]);
  expect(await inFeed(STORE, [MEDIA, "123456"])).toEqual(new Set([MEDIA]));

  // Again: nothing is copied and there's still one post.
  const copied = stored.length;
  expect(await addToFeed(STORE, USER, MEDIA)).toEqual({ added: false, left: 0 });
  expect(stored).toHaveLength(copied);
  expect(tables.posts).toHaveLength(1);
});

test("an album keeps its order, and says which videos Instagram kept back", async () => {
  media = () =>
    json({
      id: MEDIA,
      media_type: "CAROUSEL_ALBUM",
      children: {
        data: [
          { id: "1", media_type: "IMAGE", media_url: `${CDN}/1.jpg` },
          video("2", { media_url: undefined }),
          video("3"),
        ],
      },
    });
  expect(await addToFeed(STORE, USER, MEDIA)).toEqual({ added: true, left: 1 });
  expect(tables.post_media.map((m) => [m.position, m.media_type])).toEqual([
    [0, "photo"],
    [1, "video"],
  ]);
  expect(tables.posts[0]).toMatchObject({ media_type: "photo", caption: null });
});

test("a video with Instagram's own music is refused by name", async () => {
  media = () => json(video(MEDIA, { media_url: undefined }));
  expect(await addToFeed(STORE, USER, MEDIA)).toBe("music");
  expect(tables.posts ?? []).toHaveLength(0);
});

test("nothing is left behind when a video can't be stored or is too long", async () => {
  media = () => json(video(MEDIA));
  videoPut = 500;
  await expect(addToFeed(STORE, USER, MEDIA)).rejects.toThrow("not stored");
  expect(removed).toEqual(["/library/1/videos/video-0"]);
  expect(tables.posts ?? []).toHaveLength(0);

  videoPut = 200;
  videoSize = String(400 * 1024 * 1024);
  expect(await addToFeed(STORE, USER, MEDIA)).toBe("too-big");
  expect(tables.posts ?? []).toHaveLength(0);
});

test("a dropped connection and a deleted post are told apart", async () => {
  media = () => json({ error: { code: 190 } }, 400);
  expect(await addToFeed(STORE, USER, MEDIA)).toBe("reconnect");
  media = () => json({ error: { code: 100, error_subcode: 33 } }, 400);
  expect(await addToFeed(STORE, USER, MEDIA)).toBe("gone");
  tables.store_credentials = [];
  expect(await addToFeed(STORE, USER, MEDIA)).toBe("not-connected");
});
