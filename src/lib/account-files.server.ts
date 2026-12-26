import type { SupabaseClient } from "@supabase/supabase-js";

// Deletes the files an account uploaded, for /api/account/delete. Rows go by
// foreign key; files don't, and used to stay at their public addresses for good.
//
// Every uploader saves under the account's id or its store's, so a folder is
// all there is to delete. Adding an uploader with a new folder means adding it
// here:
//   posts/<user>          api.post-media, api.posts (sounds), instagram-feed
//   products/<store>      api.products.upload-image, api.staff.upload-image
//   store-theme/<store>   api.store-theme.upload-image
//   store-pieces/<store>  api.store-pieces.upload-image
//   imports/<store>       api.import.csv
//   csv/<store>, instagram/<store>   the import worker (its own repo)
// Videos are in Bunny Stream, which has no folders: their titles carry the id
// (api.post-video, instagram-feed, the worker). Profile, fit and chat photos
// are in Supabase Storage.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STORE_FOLDERS = [
  "products",
  "store-theme",
  "store-pieces",
  "imports",
  "csv",
  "instagram",
] as const;
const TIMEOUT_MS = 30_000;
const VIDEOS_PER_PAGE = 1000;
const LIST_LIMIT = 1000;

export type MediaConfig = {
  zoneUrl: string;
  password: string;
  library: string;
  streamKey: string;
};

/** Null where uploads aren't set up (the test site: Bunny's keys are live-only). */
export function mediaConfig(env: NodeJS.ProcessEnv = process.env): MediaConfig | null {
  const zone = env.BUNNY_STORAGE_ZONE_NAME;
  const password = env.BUNNY_STORAGE_PASSWORD;
  const library = env.BUNNY_STREAM_LIBRARY_ID;
  const streamKey = env.BUNNY_STREAM_API_KEY;
  if (!zone || !password || !library || !streamKey) return null;
  const endpoint = (env.BUNNY_STORAGE_ENDPOINT ?? "https://storage.bunnycdn.com").replace(
    /\/+$/,
    "",
  );
  return { zoneUrl: `${endpoint}/${zone}`, password, library, streamKey };
}

/** An id that isn't exactly a uuid must never reach a path: "posts//" is
 *  everybody's folder. */
function checkIds(ids: string[]) {
  if (ids.some((id) => !UUID.test(id))) throw new Error("account files: not an id");
}

export function accountFolders(userId: string, storeIds: string[]): string[] {
  checkIds([userId, ...storeIds]);
  return [
    `posts/${userId}`,
    ...storeIds.flatMap((id) => STORE_FOLDERS.map((folder) => `${folder}/${id}`)),
  ];
}

async function isEmpty(config: MediaConfig, folder: string): Promise<boolean> {
  const res = await fetch(`${config.zoneUrl}/${folder}/`, {
    headers: { AccessKey: config.password, Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) return true;
  if (!res.ok) throw new Error(`account files: list ${res.status}`);
  const files: unknown = await res.json();
  if (!Array.isArray(files)) throw new Error("account files: unexpected list");
  return files.length === 0;
}

async function deleteFolder(config: MediaConfig, folder: string) {
  if (await isEmpty(config, folder)) return;
  // On a folder this deletes everything inside it.
  const res = await fetch(`${config.zoneUrl}/${folder}/`, {
    method: "DELETE",
    headers: { AccessKey: config.password },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  // The list is the answer that counts: a 200 that left files behind isn't done.
  if (!(await isEmpty(config, folder))) throw new Error(`account files: delete ${res.status}`);
}

/** Whether a video's title says this id uploaded it. */
export function isVideoOf(title: string, id: string): boolean {
  return title.startsWith(`${id}/`) || title.startsWith(`instagram/${id}/`);
}

async function videosOf(config: MediaConfig, id: string): Promise<string[]> {
  const found: string[] = [];
  for (let page = 1; ; page++) {
    const res = await fetch(
      `https://video.bunnycdn.com/library/${config.library}/videos?page=${page}&itemsPerPage=${VIDEOS_PER_PAGE}&orderBy=date&search=${id}`,
      {
        headers: { AccessKey: config.streamKey, Accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    if (!res.ok) throw new Error(`account files: videos ${res.status}`);
    const { items } = (await res.json()) as { items?: { guid: string; title: string }[] | null };
    // The search only narrows it down; the title decides.
    found.push(...(items ?? []).filter((v) => isVideoOf(v.title, id)).map((v) => v.guid));
    if ((items?.length ?? 0) < VIDEOS_PER_PAGE) return found;
  }
}

async function deleteVideo(config: MediaConfig, guid: string) {
  const res = await fetch(`https://video.bunnycdn.com/library/${config.library}/videos/${guid}`, {
    method: "DELETE",
    headers: { AccessKey: config.streamKey },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok && res.status !== 404) throw new Error(`account files: video ${res.status}`);
}

/** Photos, videos, sounds and import files. Safe to run again after a failure. */
export async function deleteMedia(config: MediaConfig, userId: string, storeIds: string[]) {
  const folders = accountFolders(userId, storeIds);
  // Everything is looked up before anything goes.
  const videos = (
    await Promise.all([userId, ...storeIds].map((id) => videosOf(config, id)))
  ).flat();
  for (let i = 0; i < videos.length; i += 10) {
    await Promise.all(videos.slice(i, i + 10).map((guid) => deleteVideo(config, guid)));
  }
  await Promise.all(folders.map((folder) => deleteFolder(config, folder)));
}

async function deleteBucketFolder(admin: SupabaseClient, bucket: string, folder: string) {
  for (;;) {
    const { data, error } = await admin.storage.from(bucket).list(folder, { limit: LIST_LIMIT });
    if (error) throw error;
    if (!data?.length) return;
    const { data: removed, error: removeError } = await admin.storage
      .from(bucket)
      .remove(data.map((file) => `${folder}/${file.name}`));
    if (removeError) throw removeError;
    // Nothing went: stop, rather than ask for the same list for ever.
    if (!removed?.length) throw new Error(`account files: ${bucket} not removed`);
  }
}

/** The files behind the messages this person sent. `media_path` is written by
 *  the browser, so a path only counts inside its own conversation, and never
 *  when the other person sent that same file. */
export function ownChatFiles(
  mine: { conversation_id: string; media_path: string | null }[],
  others: Set<string>,
): string[] {
  const paths = mine.flatMap((m) =>
    m.media_path?.startsWith(`${m.conversation_id}/`) && !others.has(m.media_path)
      ? [m.media_path]
      : [],
  );
  return [...new Set(paths)];
}

async function deleteChatFiles(admin: SupabaseClient, userId: string) {
  for (let from = 0; ; from += LIST_LIMIT) {
    const { data, error } = await admin
      .from("messages")
      .select("conversation_id, media_path")
      .eq("sender_id", userId)
      .not("media_path", "is", null)
      .order("id")
      .range(from, from + LIST_LIMIT - 1);
    if (error) throw error;
    const rows = (data ?? []) as { conversation_id: string; media_path: string | null }[];
    // In small groups: the paths go in the request's address.
    for (let i = 0; i < rows.length; i += 50) {
      const group = rows.slice(i, i + 50);
      const { data: shared, error: sharedError } = await admin
        .from("messages")
        .select("media_path")
        .neq("sender_id", userId)
        .in(
          "media_path",
          group.map((m) => m.media_path),
        );
      if (sharedError) throw sharedError;
      const others = new Set((shared ?? []).map((m) => (m as { media_path: string }).media_path));
      const paths = ownChatFiles(group, others);
      if (!paths.length) continue;
      const { error: removeError } = await admin.storage.from("chat-media").remove(paths);
      if (removeError) throw removeError;
    }
    if (rows.length < LIST_LIMIT) return;
  }
}

/** Profile photo, fit photo, and photos and voice notes sent in messages and to
 *  support. Reads the messages, so it runs before they're deleted. */
export async function deletePersonalFiles(admin: SupabaseClient, userId: string) {
  checkIds([userId]);
  await Promise.all([
    deleteBucketFolder(admin, "avatars", userId),
    deleteBucketFolder(admin, "chat-media", `support/${userId}`),
    deleteChatFiles(admin, userId),
  ]);
}
