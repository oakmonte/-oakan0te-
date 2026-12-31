import { afterEach, beforeEach, expect, test } from "bun:test";
import { photo, startFakes, STORE } from "./fake-services.js";

const { needsRunner, runBurst } = await import("../../import-runner.server");

const FILE = "https://files.test/import.csv";
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const csv = (n: number) =>
  [
    "Handle,Product Title,Selling Price,Stock Qty,Main Image,Additional Images",
    ...Array.from(
      { length: n },
      (_, i) =>
        `id-${i},Perfume ${i},${1000 + i},2,https://old.test/${i}.jpg,"https://old.test/x.jpg, https://old.test/y.jpg"`,
    ),
  ].join("\n");

let fakes: ReturnType<typeof startFakes>;
beforeEach(() => {
  fakes = startFakes({ [FILE]: csv(5) } as never);
  const files = fakes.files as Record<string, unknown>;
  for (const name of [0, 1, 2, 3, 4, "x", "y"]) files[`https://old.test/${name}.jpg`] = photo;
});
afterEach(() => fakes.stop());

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const products = () => fakes.db.products as Row[];
function queue(over: Row = {}) {
  const row: Row = {
    id: crypto.randomUUID(),
    store_id: STORE,
    platform: "csv",
    status: "pending",
    file_path: FILE,
    metadata: {},
    result: null,
    heartbeat_at: null,
    created_at: ago(1),
    ...over,
  };
  (fakes.db.import_jobs as Row[]).push(row);
  return row;
}

test("a short import finishes in one go, photos on our own storage", async () => {
  const job = queue();
  expect(await runBurst(job.id)).toBe("done");
  expect(job.status).toBe("succeeded");
  expect(job.result.created).toBe(5);
  const variants = fakes.db.product_variants as Row[];
  expect(variants).toHaveLength(5);
  for (const v of variants) {
    expect(v.main_image_url).toStartWith("https://cdn.test/csv/");
    expect(v.additional_image_urls).toHaveLength(2);
  }
});

test("a long one carries on where it stopped, each product once", async () => {
  const job = queue();
  // One product per burst: time is already up after the first is saved.
  const patch = fakes.db.products as Row[];
  let bursts = 0;
  for (; bursts < 20; bursts++) {
    const realNow = Date.now;
    const had = patch.length;
    Date.now = () => realNow() + (products().length > had ? 1000 : 0);
    const outcome = await runBurst(job.id, { burstMs: 900 });
    Date.now = realNow;
    if (outcome === "done") break;
    expect(outcome).toBe("more");
    expect(job.status).toBe("pending");
    expect(job.result.created).toBe(products().length);
  }
  expect(bursts).toBeGreaterThan(3);
  expect(job.status).toBe("succeeded");
  expect(job.result.created).toBe(5);
  expect(new Set(products().map((p) => p.external_handle)).size).toBe(5);
  expect(products()).toHaveLength(5);
});

test("killed in the middle of a product: that one is completed, not doubled", async () => {
  const job = queue({ status: "running", heartbeat_at: ago(3) });
  job.result = { done: ["id-0"], created: 1, updated: 0, failed: 0, failures: [], warnings: [] };
  products().push(
    {
      id: "p0",
      store_id: STORE,
      source_platform: "csv",
      external_handle: "id-0",
      status: "active",
    },
    { id: "p1", store_id: STORE, source_platform: "csv", external_handle: "id-1", status: "draft" },
  );
  expect(await runBurst(job.id)).toBe("done");
  expect(products()).toHaveLength(5);
  const of = (id: string) =>
    (fakes.db.product_variants as Row[]).filter((v) => v.product_id === id);
  expect(of("p0")).toHaveLength(0); // already dealt with: left alone
  expect(of("p1")).toHaveLength(1);
  expect(job.result.created + job.result.updated).toBe(5);
});

test("someone is working on it: hands off", async () => {
  const job = queue({ status: "running", heartbeat_at: ago(0.5) });
  expect(needsRunner(job as never)).toBe(false);
  expect(await runBurst(job.id)).toBe("not-mine");
  expect(products()).toHaveLength(0);
});

test("two bursts started at the same moment: one does the work", async () => {
  const job = queue();
  const outcomes = await Promise.all([runBurst(job.id), runBurst(job.id)]);
  expect(outcomes.sort()).toEqual(["done", "not-mine"]);
  expect(products()).toHaveLength(5);
});

test("a second import of the same store waits for the first", async () => {
  queue({ status: "running", heartbeat_at: ago(0.1), created_at: ago(2) });
  const second = queue();
  expect(await runBurst(second.id)).toBe("not-mine");
  expect(second.status).toBe("pending");
});

test("two imports of one store at the same moment: nothing doubled, neither lost", async () => {
  const first = queue({ created_at: ago(2) });
  const second = queue();
  await Promise.all([runBurst(first.id), runBurst(second.id)]);
  expect(first.status).toBe("succeeded");
  await runBurst(second.id);
  expect(second.status).toBe("succeeded");
  expect(products()).toHaveLength(5);
});

test("one that dies every time is given up on, and says so", async () => {
  const job = queue({ status: "running", heartbeat_at: ago(3) });
  job.result = {
    done: ["id-0"],
    created: 1,
    updated: 0,
    failed: 0,
    failures: [],
    warnings: [],
    stalls: 3,
  };
  expect(await runBurst(job.id)).toBe("done");
  expect(job.status).toBe("partial");
  expect(job.error).toContain("kept stopping after 1 products");
});

test("a bad file and an unknown source end as failed, never stuck", async () => {
  const bad = queue({ file_path: "https://files.test/missing.csv" });
  expect(await runBurst(bad.id)).toBe("done");
  expect(bad.status).toBe("failed");
  const unknown = queue({ platform: "etsy" });
  expect(await runBurst(unknown.id)).toBe("done");
  expect(unknown.status).toBe("failed");
});

test("no file storage (the test site): the import is left for live", async () => {
  const zone = process.env.BUNNY_STORAGE_ZONE_NAME;
  delete process.env.BUNNY_STORAGE_ZONE_NAME;
  const job = queue();
  const outcome = await runBurst(job.id);
  process.env.BUNNY_STORAGE_ZONE_NAME = zone;
  expect(outcome).toBe("not-mine");
  expect(job.status).toBe("pending");
});
