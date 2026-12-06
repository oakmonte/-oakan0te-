// Oakmonte's service worker: keeps the app's code on the phone so it opens
// from the device instead of re-downloading, and opens saved screens with no
// connection. Registered by src/lib/offline-app.ts with ?v=<build id>, so every
// deploy is a new worker -- that IS the update path (see offline-app.ts).
//
// What it does, and only this:
//   - /assets/* (content-hashed, never change): from the phone when saved,
//     otherwise from the network and saved. Always correct, since a changed
//     file gets a new name.
//   - Google Fonts: the same.
//   - Page loads: the NETWORK first, so content and new deploys are never
//     held back. Only when the network fails or is very slow does it answer
//     with the last saved copy of that page, or a small offline notice.
//   - Feed videos (Bunny Stream `/original` files): kept on the phone after
//     their first play, so the endless feed's repeats and scrolling back play
//     from the device instead of paying Bunny for the same bytes again. See
//     feedVideo() below.
//   - Feed photos and video covers (cdn.oakmonte.store/posts/...): the same,
//     whole files kept after their first load. See feedPhoto().
//   - Never touched: API routes, Supabase, payments, sign-in, checkout,
//     orders, messages, other origins. Those pages are never saved on the phone.
//
// KILL SWITCH. If this ever misbehaves in production, replace this whole file
// with:
//     self.addEventListener("install", () => self.skipWaiting());
//     self.addEventListener("activate", (e) => e.waitUntil(
//       caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k))))
//         .then(() => self.registration.unregister())));
// Browsers re-check this script on every page load, so every installed copy
// removes itself on its next visit.

const ASSETS = "oak-assets-v1";
const PAGES = "oak-pages-v1";
const FONTS = "oak-fonts-v1";
// The Offline videos page, pinned (never trimmed, kept through sign-out) so it
// opens on a cold start with no connection.
const SHELL = "oak-shell-v1";
// Saved posts' media, written and read by the page (lib/offline-videos.ts).
// This worker never touches it except to leave it alone on activate.
const OFFLINE_MEDIA = "oak-offline-v1";
const SHELL_PATH = "/offline-videos";
// Feed videos: whole files, and the byte ranges of ones still being assembled.
const FEED_VIDEO = "oak-feed-video-v1";
const FEED_PARTS = "oak-feed-video-parts-v1";
// Feed photos and video covers, whole files.
const FEED_PHOTO = "oak-feed-photo-v1";
const KNOWN = [ASSETS, PAGES, FONTS, SHELL, OFFLINE_MEDIA, FEED_VIDEO, FEED_PARTS, FEED_PHOTO];

const MAX_ASSETS = 400;
const MAX_PAGES = 40;
const MAX_FONTS = 60;
// Feed videos are 720p clips, usually 1-5 MB: 40 of them is well under the
// space a phone gives a site. Oldest go first. A file over MAX_VIDEO_BYTES is
// never kept (a long upload would crowd out dozens of short ones).
const MAX_FEED_VIDEOS = 40;
const MAX_FEED_PARTS = 160;
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
// Feed photos are about 0.3-0.8 MB each: 150 is roughly 75 MB at most.
const MAX_FEED_PHOTOS = 150;
// On a slow connection, how long a page load waits for the network before the
// saved copy is used instead (the network answer still refreshes the copy).
const NAV_TIMEOUT_MS = 3500;

// Pages that are never saved: private, payment or auth flows.
const NEVER_SAVE = [
  "/api/",
  "/auth/",
  "/sign-in",
  "/sign-up",
  "/checkout",
  "/cart",
  "/order",
  "/orders",
  "/messages",
  "/store/orders",
  "/store/finance",
];

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      if (self.registration.navigationPreload) {
        await self.registration.navigationPreload.enable();
      }
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k.startsWith("oak-") && !KNOWN.includes(k)).map((k) => caches.delete(k)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  const data = event.data || {};
  // The page lists the /assets/* files it loaded before this worker was in
  // charge (the very first visit), so they're saved too.
  if (data.type === "oak-prime" && Array.isArray(data.urls)) {
    event.waitUntil(prime(data.urls));
  }
  // Sign-out: forget saved pages so the next person on this phone doesn't
  // open the last one's screens offline.
  // Someone saved a post for offline (or opened Offline videos): pin that page
  // and the files it needs.
  if (data.type === "oak-prime-offline-shell") {
    event.waitUntil(pinShell(Array.isArray(data.assets) ? data.assets : []));
  }
  if (data.type === "oak-clear-pages") {
    event.waitUntil(caches.delete(PAGES));
  }
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  if (url.origin === "https://fonts.googleapis.com" || url.origin === "https://fonts.gstatic.com") {
    event.respondWith(cacheFirst(request, FONTS, MAX_FONTS));
    return;
  }
  if (isFeedVideo(url)) {
    event.respondWith(feedVideo(event));
    return;
  }
  if (isFeedPhoto(url)) {
    event.respondWith(feedPhoto(event));
    return;
  }
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    if (neverSave(url.pathname)) {
      event.respondWith(networkOrOffline(event));
      return;
    }
    event.respondWith(page(event, url));
    return;
  }

  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(cacheFirst(request, ASSETS, MAX_ASSETS));
  }
});

function neverSave(path) {
  return NEVER_SAVE.some((p) =>
    p.endsWith("/") ? path.startsWith(p) : path === p || path.startsWith(p + "/"),
  );
}

async function cacheFirst(request, cacheName, max) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  // Opaque responses are skipped: the browser pads them to megabytes of quota.
  if (res.ok && res.type !== "opaque") {
    await cache.put(request, res.clone());
    trim(cache, max);
  }
  return res;
}

async function page(event, url) {
  const cache = await caches.open(PAGES);
  const key = url.origin + url.pathname + url.search;
  let copy = null;
  const network = (async () => {
    const preloaded = await event.preloadResponse;
    const res = preloaded || (await fetch(event.request));
    if (res.ok && !res.redirected && isHtml(res)) {
      copy = res.clone();
      await cache.put(key, res.clone());
      trim(cache, MAX_PAGES);
    }
    return res;
  })();
  // A saved page is only any use with its stylesheets: after a deploy the old
  // ones are gone from the server, so a saved copy shown on a slow connection
  // rendered as bare, unstyled HTML. Save them alongside the page.
  event.waitUntil(
    network
      .then(() => copy && copy.text())
      .then((html) => html && prime(stylesheetsIn(html)))
      .catch(() => {}),
  );

  let saved = await cache.match(key);
  if (!saved && url.pathname === SHELL_PATH) {
    saved = await (await caches.open(SHELL)).match(SHELL_PATH);
  }
  if (!saved) {
    try {
      return await network;
    } catch {
      return offlinePage();
    }
  }
  // Network first; the saved copy only if it fails or takes too long.
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), NAV_TIMEOUT_MS));
  try {
    const res = await Promise.race([network, timeout]);
    return res || saved;
  } catch {
    return saved;
  }
}

async function networkOrOffline(event) {
  try {
    const preloaded = await event.preloadResponse;
    return preloaded || (await fetch(event.request));
  } catch {
    return offlinePage();
  }
}

function stylesheetsIn(html) {
  return [...html.matchAll(/["'(](\/assets\/[^"'()\s?#]+\.css)/g)].map(
    (m) => new URL(m[1], self.location.origin).href,
  );
}

function isHtml(res) {
  return (res.headers.get("content-type") || "").includes("text/html");
}

async function pinShell(assets) {
  // The page as this release serves it, plus every file it names (its route
  // chunk, CSS, preloads). Without those, a release that landed after the
  // last visit leaves a pinned page whose code was never downloaded, and it
  // fails offline with "Failed to fetch dynamically imported module".
  let named = [];
  try {
    const res = await fetch(SHELL_PATH, { credentials: "same-origin" });
    if (res.ok && isHtml(res)) {
      const html = await res.clone().text();
      named = [...html.matchAll(/["'(](\/assets\/[^"'()\s?#]+)/g)].map((m) => m[1]);
      await (await caches.open(SHELL)).put(SHELL_PATH, res.clone());
      // Also the saved-pages copy, so an older saved copy can't win.
      await (await caches.open(PAGES)).put(self.location.origin + SHELL_PATH, res);
    }
  } catch {
    // Offline right now: the page saves itself the next time it's opened online.
  }
  const urls = [...new Set([...named, ...assets])].map(
    (a) => new URL(a, self.location.origin).href,
  );
  await prime(urls);
}

async function prime(urls) {
  const cache = await caches.open(ASSETS);
  const wanted = urls
    .filter((u) => {
      try {
        const url = new URL(u);
        return url.origin === self.location.origin && url.pathname.startsWith("/assets/");
      } catch {
        return false;
      }
    })
    .slice(0, 150);
  for (const u of wanted) {
    if (await cache.match(u)) continue;
    try {
      const res = await fetch(u);
      if (res.ok) await cache.put(u, res);
    } catch {
      // Offline or gone: it'll be saved the next time it's used.
    }
  }
  trim(cache, MAX_ASSETS);
}

// Oldest first: Cache Storage keeps insertion order.
async function trim(cache, max) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

// ---------------------------------------------------------------------------
// Feed videos
//
// A post's video is one MP4 on Bunny Stream's CDN (vz-*.b-cdn.net/<id>/original),
// which allows cross-origin reads, answers byte ranges and only serves pages on
// our own domains (hotlink protection, by Referer). The <video> element asks
// for it in ranges.
//
// First play: each request goes to Bunny exactly as before (so playback starts
// as fast as ever and no extra bytes are downloaded), and a copy of the bytes
// that come back is kept. Once the kept ranges cover the whole file, it's
// stored whole. From then on every request for it -- any range -- is answered
// from the phone, and Bunny isn't asked again.
//
// Anything unexpected (Bunny refusing, a CORS failure, a broken cache) falls
// back to the plain network request the page would have made anyway.

function isFeedVideo(url) {
  return /^vz-[\w-]+\.b-cdn\.net$/.test(url.hostname) && url.pathname.endsWith("/original");
}

async function feedVideo(event) {
  const request = event.request;
  const key = request.url.split("#")[0];
  const rangeHeader = request.headers.get("range");
  try {
    const whole = await (await caches.open(FEED_VIDEO)).match(key);
    if (whole) return await fromWhole(whole, rangeHeader);
  } catch {
    // A broken cache entry: go to the network.
  }
  let res;
  try {
    // CORS mode so the bytes can be read and kept; the element's own request
    // is no-cors (opaque). The page's address goes as the Referer, which is
    // what Bunny's hotlink protection checks.
    res = await fetch(key, {
      ...fetchOpts(request),
      headers: rangeHeader ? { Range: rangeHeader } : {},
    });
  } catch {
    return fetch(request);
  }
  if (res.status === 200 || res.status === 206) {
    event.waitUntil(keepVideo(key, rangeHeader, res.clone(), fetchOpts(request)).catch(() => {}));
    return res;
  }
  return fetch(request);
}

function fetchOpts(request) {
  return {
    mode: "cors",
    credentials: "omit",
    referrer: request.referrer && request.referrer !== "about:client" ? request.referrer : "/",
  };
}

// A video's full size, for working out whether the kept pieces cover it.
// Bunny doesn't expose Content-Range to scripts (only Content-Length), so the
// size comes from the request when it runs to the end ("bytes=S-"), else from
// a HEAD request -- headers only, no video bytes.
const sizes = new Map();
async function fileSize(key, opts) {
  if (sizes.has(key)) return sizes.get(key);
  const head = await fetch(key, { ...opts, method: "HEAD" });
  const n = Number(head.headers.get("content-length"));
  if (!head.ok || !n) return 0;
  sizes.set(key, n);
  return n;
}

async function keepVideo(key, rangeHeader, res, opts) {
  const type = res.headers.get("content-type") || "video/mp4";
  if (res.status === 200) {
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_VIDEO_BYTES) return;
    await storeWhole(key, new Blob([buf], { type }));
    return;
  }
  // Where this piece starts: Content-Range when readable, else the Range we
  // asked for (the CDN answers exactly that).
  const cr = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get("content-range") || "");
  const asked = /^bytes=(\d+)-(\d*)$/.exec((rangeHeader || "").trim());
  if (!cr && !asked) return;
  const start = cr ? Number(cr[1]) : Number(asked[1]);
  // The whole response, even if the player moved on (scrolled away): the
  // clone keeps downloading, and those bytes are the ones a repeat needs.
  const buf = await res.arrayBuffer();
  if (!buf.byteLength) return;
  let total = cr ? Number(cr[3]) : asked && asked[2] === "" ? start + buf.byteLength : 0;
  if (!total) total = await fileSize(key, opts);
  if (!total || total > MAX_VIDEO_BYTES) return;
  const parts = await caches.open(FEED_PARTS);
  const partKey = `${key}?oak-part=${start}&oak-len=${buf.byteLength}&oak-total=${total}`;
  await parts.put(partKey, new Response(buf, { headers: { "Content-Type": type } }));
  trim(parts, MAX_FEED_PARTS);
  await assemble(key, total, type, parts);
}

// Joins a video's kept ranges into the whole file once they cover all of it.
async function assemble(key, total, type, parts) {
  const mine = (await parts.keys()).filter((r) => r.url.startsWith(key + "?oak-part="));
  const ranges = mine
    .map((r) => {
      const q = new URL(r.url).searchParams;
      return { req: r, start: Number(q.get("oak-part")), len: Number(q.get("oak-len")) };
    })
    .sort((a, b) => a.start - b.start);
  // Do the ranges reach from 0 to the end with no gap?
  let covered = 0;
  for (const r of ranges) {
    if (r.start > covered) return;
    covered = Math.max(covered, r.start + r.len);
  }
  if (covered < total) return;
  const pieces = [];
  let at = 0;
  for (const r of ranges) {
    if (r.start + r.len <= at) continue;
    const hit = await parts.match(r.req);
    if (!hit) return;
    const buf = await hit.arrayBuffer();
    pieces.push(buf.slice(at - r.start));
    at = r.start + r.len;
    if (at >= total) break;
  }
  const blob = new Blob(pieces, { type });
  if (blob.size !== total) return;
  await storeWhole(key, blob);
  await Promise.all(ranges.map((r) => parts.delete(r.req)));
}

async function storeWhole(key, blob) {
  const cache = await caches.open(FEED_VIDEO);
  await cache.put(
    key,
    new Response(blob, {
      headers: { "Content-Type": blob.type || "video/mp4", "Content-Length": String(blob.size) },
    }),
  );
  trim(cache, MAX_FEED_VIDEOS);
}

// ---------------------------------------------------------------------------
// Feed photos and video covers
//
// Post photos and covers live on cdn.oakmonte.store/posts/... (Bunny Storage
// behind our own domain), which allows cross-origin reads. Each is a whole
// file, so: from the phone when kept, else from the network and kept. Read in
// CORS mode, because an <img>'s own request is no-cors and an opaque answer
// can't be kept sensibly (browsers pad it to megabytes of quota). A failure
// falls back to the plain request the page would have made.

function isFeedPhoto(url) {
  return url.hostname === "cdn.oakmonte.store" && url.pathname.startsWith("/posts/");
}

async function feedPhoto(event) {
  const request = event.request;
  const key = request.url.split("#")[0];
  try {
    const cache = await caches.open(FEED_PHOTO);
    const hit = await cache.match(key);
    if (hit) return hit;
    const res = await fetch(key, fetchOpts(request));
    if (!res.ok) return fetch(request);
    event.waitUntil(
      cache
        .put(key, res.clone())
        .then(() => trim(cache, MAX_FEED_PHOTOS))
        .catch(() => {}),
    );
    return res;
  } catch {
    return fetch(request);
  }
}

// Answers a request from a stored whole file, honouring its Range header the
// way the CDN does (Safari won't play a video that can't be read in ranges).
async function fromWhole(whole, rangeHeader) {
  const blob = await whole.blob();
  const size = blob.size;
  const type = whole.headers.get("content-type") || "video/mp4";
  const m = /^bytes=(\d*)-(\d*)$/.exec((rangeHeader || "").trim());
  if (!m || (m[1] === "" && m[2] === "")) {
    return new Response(blob, {
      status: 200,
      headers: { "Content-Type": type, "Content-Length": String(size), "Accept-Ranges": "bytes" },
    });
  }
  let start;
  let end;
  if (m[1] === "") {
    // "bytes=-N": the last N bytes.
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    headers: {
      "Content-Type": type,
      "Content-Length": String(end - start + 1),
      "Content-Range": `bytes ${start}-${end}/${size}`,
      "Accept-Ranges": "bytes",
    },
  });
}

function offlinePage() {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Offline · Oakmonte</title><style>html,body{height:100%;margin:0}body{display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;background:#fff;color:#111827;padding:24px;box-sizing:border-box;text-align:center}h1{font-size:20px;margin:0 0 8px}p{margin:0 0 20px;color:#667085;font-size:15px;line-height:1.5}button{border:0;border-radius:999px;background:#111827;color:#fff;font:600 15px system-ui;padding:13px 26px}</style></head><body><div><h1>You're offline</h1><p>This page hasn't been saved on your phone yet.<br>Connect to the internet and try again.</p><button onclick="location.reload()">Try again</button></div></body></html>`;
  return new Response(html, {
    status: 503,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
