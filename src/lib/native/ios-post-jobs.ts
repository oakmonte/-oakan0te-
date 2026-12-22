import { supabase } from "@/lib/integrations/my-supabase/client";
import type { VideoCheckpoint } from "./background-video-upload";

export type IosPostJob = {
  id: string;
  owner: string;
  createdAt: number;
  kind: "published" | "draft";
  entries: [string, FormDataEntryValue][];
  publishEntries?: [string, FormDataEntryValue][];
  videos: Record<number, VideoCheckpoint>;
};

const table = "jobs";
let connection: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("oakmonte-ios-post-uploads", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(table, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return connection;
}

async function query<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
) {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(table, mode);
    const request = action(transaction.objectStore(table));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("Could not save upload on this phone"));
  });
}

export async function saveIosPost(job: IosPostJob) {
  await query("readwrite", (store) => store.put(job));
}

export async function removeIosPost(id: string) {
  await query("readwrite", (store) => store.delete(id));
}

export async function listIosPosts(owner: string) {
  const jobs: IosPostJob[] = await query("readonly", (store) => store.getAll());
  return jobs.filter((job) => job.owner === owner).sort((a, b) => a.createdAt - b.createdAt);
}

export async function iosUploadOwner() {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}
