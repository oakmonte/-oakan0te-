import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  accountFolders,
  deleteMedia,
  deletePersonalFiles,
  isVideoOf,
  mediaConfig,
  ownChatFiles,
} from "./account-files.server";

const ME = "11111111-1111-4111-8111-111111111111";
const THEM = "22222222-2222-4222-8222-222222222222";
const SHOP = "33333333-3333-4333-8333-333333333333";
const OTHER_SHOP = "44444444-4444-4444-8444-444444444444";
const config = {
  zoneUrl: "https://storage.bunnycdn.com/zone",
  password: "p",
  library: "9",
  streamKey: "k",
};

let files: string[];
let videos: { guid: string; title: string }[];
let brokenFolder: string | null;
let deletes: string[];
const realFetch = globalThis.fetch;

beforeEach(() => {
  brokenFolder = null;
  deletes = [];
  files = [
    `posts/${ME}/a/media-0.jpg`,
    `posts/${THEM}/a/media-0.jpg`,
    `products/${SHOP}/1.jpg`,
    `products/${OTHER_SHOP}/1.jpg`,
    `store-theme/${SHOP}/logo.png`,
    `csv/${SHOP}/shirt/1.jpg`,
    `instagram/${SHOP}/9/1.jpg`,
  ];
  videos = [
    { guid: "v1", title: `${ME}/x` },
    { guid: "v2", title: `instagram/${ME}/y` },
    { guid: "v3", title: `instagram/${SHOP}/9/clip.mp4` },
    { guid: "v4", title: `${THEM}/x` },
    // Mentions the id without being theirs.
    { guid: "v5", title: `${THEM}/${ME}` },
  ];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    if (method === "DELETE") deletes.push(url.pathname);
    if (url.hostname === "video.bunnycdn.com") {
      if (method === "DELETE") {
        const guid = url.pathname.split("/").pop();
        videos = videos.filter((v) => v.guid !== guid);
        return Response.json({});
      }
      const search = url.searchParams.get("search")!;
      return Response.json({ items: videos.filter((v) => v.title.includes(search)) });
    }
    const folder = url.pathname.replace("/zone/", "");
    if (method === "DELETE") {
      if (folder !== brokenFolder) files = files.filter((f) => !f.startsWith(folder));
      return Response.json({});
    }
    return Response.json(files.filter((f) => f.startsWith(folder)));
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("deleteMedia", () => {
  test("deletes this account's files and videos, and nobody else's", async () => {
    await deleteMedia(config, ME, [SHOP]);
    expect(files).toEqual([`posts/${THEM}/a/media-0.jpg`, `products/${OTHER_SHOP}/1.jpg`]);
    expect(videos.map((v) => v.guid)).toEqual(["v4", "v5"]);
  });

  test("a buyer with no files: nothing is deleted, nothing fails", async () => {
    await deleteMedia(config, "55555555-5555-4555-8555-555555555555", []);
    expect(deletes).toEqual([]);
  });

  test("fails when files are still there, and works when run again", async () => {
    brokenFolder = `products/${SHOP}/`;
    await expect(deleteMedia(config, ME, [SHOP])).rejects.toThrow();
    brokenFolder = null;
    await deleteMedia(config, ME, [SHOP]);
    expect(files).toHaveLength(2);
  });

  test("an id that isn't a uuid deletes nothing", async () => {
    for (const bad of ["", "..", `${ME}/..`]) {
      await expect(deleteMedia(config, bad, [])).rejects.toThrow();
      await expect(deleteMedia(config, ME, [bad])).rejects.toThrow();
      expect(() => accountFolders(bad, [])).toThrow();
    }
    expect(deletes).toEqual([]);
  });
});

test("isVideoOf reads the front of the title", () => {
  expect(isVideoOf(`${ME}/x`, ME)).toBe(true);
  expect(isVideoOf(`${THEM}/${ME}/x`, ME)).toBe(false);
});

test("mediaConfig is null unless every key is set", () => {
  const env = {
    BUNNY_STORAGE_ZONE_NAME: "zone",
    BUNNY_STORAGE_PASSWORD: "p",
    BUNNY_STREAM_LIBRARY_ID: "9",
    BUNNY_STREAM_API_KEY: "k",
  } as unknown as NodeJS.ProcessEnv;
  expect(mediaConfig(env)).toEqual(config);
  expect(mediaConfig({ ...env, BUNNY_STREAM_API_KEY: "" })).toBeNull();
});

test("ownChatFiles skips other conversations and files the other person sent", () => {
  const mine = [
    { conversation_id: "c1", media_path: "c1/mine.jpg" },
    { conversation_id: "c1", media_path: "c1/theirs.jpg" },
    { conversation_id: "c1", media_path: "c2/elsewhere.jpg" },
    { conversation_id: "c1", media_path: null },
  ];
  expect(ownChatFiles(mine, new Set(["c1/theirs.jpg"]))).toEqual(["c1/mine.jpg"]);
});

test("deletePersonalFiles empties the profile, support and chat photos", async () => {
  const buckets: Record<string, string[]> = {
    avatars: [`${ME}/avatar.jpg`, `${ME}/body-photo.png`, `${THEM}/avatar.jpg`],
    "chat-media": [`support/${ME}/1.jpg`, `support/${THEM}/1.jpg`, "c1/mine.jpg", "c1/theirs.jpg"],
  };
  const messages = [
    { sender_id: ME, conversation_id: "c1", media_path: "c1/mine.jpg" },
    { sender_id: THEM, conversation_id: "c1", media_path: "c1/theirs.jpg" },
  ];
  const query = () => {
    let rows = messages;
    const q = {
      select: () => q,
      not: () => q,
      order: () => q,
      eq: (_: string, v: string) => ((rows = rows.filter((m) => m.sender_id === v)), q),
      neq: (_: string, v: string) => ((rows = rows.filter((m) => m.sender_id !== v)), q),
      range: async () => ({ data: rows, error: null }),
      in: async (_: string, v: string[]) => ({
        data: rows.filter((m) => v.includes(m.media_path)),
        error: null,
      }),
    };
    return q;
  };
  const admin = {
    from: query,
    storage: {
      from: (bucket: string) => ({
        list: async (folder: string) => ({
          data: buckets[bucket]
            .filter((f) => f.startsWith(`${folder}/`))
            .map((f) => ({ name: f.slice(folder.length + 1) })),
          error: null,
        }),
        remove: async (paths: string[]) => {
          buckets[bucket] = buckets[bucket].filter((f) => !paths.includes(f));
          return { data: paths, error: null };
        },
      }),
    },
  } as unknown as SupabaseClient;
  await deletePersonalFiles(admin, ME);
  expect(buckets.avatars).toEqual([`${THEM}/avatar.jpg`]);
  expect(buckets["chat-media"]).toEqual([`support/${THEM}/1.jpg`, "c1/theirs.jpg"]);
});
