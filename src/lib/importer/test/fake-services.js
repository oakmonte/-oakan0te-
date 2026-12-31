// A pretend Supabase (just enough PostgREST), Bunny and source website, all
// behind global fetch. Lets the tests run the worker's real job code end to end
// without a network or a database.

export const STORE = "11111111-1111-1111-1111-111111111111";

process.env.MY_SUPABASE_SERVICE_ROLE_KEY = "test";
process.env.BUNNY_STORAGE_ZONE_NAME = "zone";
process.env.BUNNY_STORAGE_PASSWORD = "test";
process.env.BUNNY_STORAGE_ENDPOINT = "https://storage.test";
process.env.BUNNY_PULL_ZONE_HOSTNAME = "cdn.test";
process.env.LOG_LEVEL = "error";

// child table -> [column, parent table], all ON DELETE CASCADE like the real ones
const CASCADES = {
  product_options: [["product_id", "products"]],
  product_option_values: [["option_id", "product_options"]],
  product_variants: [["product_id", "products"]],
  product_variant_options: [
    ["variant_id", "product_variants"],
    ["option_id", "product_options"],
  ],
  product_variant_stock: [["variant_id", "product_variants"]],
  offers: [["variant_id", "product_variants"]],
};
const NOT_NULL = { products: ["store_id", "handle", "status"], product_variants: ["product_id"] };

export function startFakes(files = {}) {
  const db = {
    products: [],
    product_options: [],
    product_option_values: [],
    product_variants: [],
    product_variant_options: [],
    product_variant_stock: [],
    offers: [],
    import_jobs: [],
    store_credentials: [],
  };
  const uploads = new Map();
  /** Set to a table name to make the next write to it fail. */
  const faults = { failInsertsTo: null, times: 0 };

  const json = (body, status = 200) =>
    new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  function remove(table, rows) {
    db[table] = db[table].filter((row) => !rows.includes(row));
    for (const [child, links] of Object.entries(CASCADES)) {
      for (const [column, parent] of links) {
        if (parent !== table) continue;
        const gone = db[child].filter((c) => rows.some((r) => r.id === c[column]));
        if (gone.length) remove(child, gone);
      }
    }
  }

  function matching(table, params) {
    return db[table].filter((row) =>
      [...params].every(([key, raw]) => {
        if (["select", "order", "limit", "columns", "on_conflict"].includes(key)) return true;
        const value = String(row[key]);
        if (raw.startsWith("eq.")) return value === raw.slice(3);
        if (raw.startsWith("in.(")) {
          return raw
            .slice(4, -1)
            .split(",")
            .map((v) => v.replace(/^"|"$/g, ""))
            .includes(value);
        }
        if (raw.startsWith("neq.")) return value !== raw.slice(4);
        if (raw.startsWith("lt.")) return row[key] != null && value < raw.slice(3);
        throw new Error(`fake database: unsupported filter ${key}=${raw}`);
      }),
    );
  }

  async function database(url, init) {
    const table = url.pathname.split("/").pop();
    const headers = new Headers(init.headers);
    const single = (headers.get("Accept") ?? "").includes("vnd.pgrst.object");
    const prefer = headers.get("Prefer") ?? "";
    const respond = (rows, status) => {
      if (single)
        return rows.length === 1 ? json(rows[0], status) : json({ message: "not one row" }, 406);
      return json(rows, status);
    };

    if (init.method === "GET") return respond(matching(table, url.searchParams), 200);

    if (init.method === "POST") {
      if (faults.failInsertsTo === table && faults.times > 0) {
        faults.times -= 1;
        return json({ message: "pretend outage" }, 500);
      }
      const body = JSON.parse(init.body);
      const saved = [];
      for (const incoming of Array.isArray(body) ? body : [body]) {
        for (const column of NOT_NULL[table] ?? []) {
          if (incoming[column] == null) {
            return json(
              { message: `null value in column "${column}" violates not-null constraint` },
              400,
            );
          }
        }
        const existing = incoming.id && db[table].find((row) => row.id === incoming.id);
        if (existing && !prefer.includes("merge-duplicates"))
          return json({ message: "duplicate key" }, 409);
        const row = existing ?? { id: crypto.randomUUID() };
        Object.assign(row, incoming);
        if (!existing) db[table].push(row);
        saved.push(row);
      }
      return prefer.includes("return=representation") ? respond(saved, 201) : json([], 201);
    }

    const rows = matching(table, url.searchParams);
    if (init.method === "PATCH") {
      for (const row of rows) Object.assign(row, JSON.parse(init.body));
    } else if (init.method === "DELETE") {
      remove(table, rows);
    }
    return prefer.includes("return=representation") ? respond(rows, 200) : json(null, 204);
  }

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : (input.url ?? input));
    const request = { method: "GET", ...init };
    // Whatever project the app points at: nothing here ever leaves this computer.
    if (url.host.endsWith(".supabase.co")) return database(url, request);
    if (url.host === "storage.test") {
      uploads.set(url.pathname, await new Response(init.body).text());
      return new Response("", { status: 201 });
    }
    const file = files[url.href];
    if (file === undefined) return new Response("not found", { status: 404 });
    if (typeof file === "string")
      return new Response(file, { headers: { "Content-Type": "text/csv" } });
    return new Response(file.body, { headers: { "Content-Type": file.type } });
  };

  return { db, uploads, files, faults, stop: () => (globalThis.fetch = realFetch) };
}

export const photo = { body: "jpeg bytes", type: "image/jpeg" };

export function job(platform, url, metadata = {}) {
  return {
    id: crypto.randomUUID(),
    store_id: STORE,
    platform,
    status: "running",
    file_path: url,
    metadata,
  };
}
