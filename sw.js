const CACHE_NAME = "ailearn-v20270102-68";
const STATIC_ASSETS = [
  "/",
  "/manifest.json",
  "/icons/icon.svg",
  "/icons/apple-touch-icon.png",
  "/icons/icon-192.png",
  "/shared/design.css",
  "/shared/config.js",
  "/shared/v4.js",
  "/shared/murphy-cards.js",
  "/shared/uptake.js",
  "/shared/auth.js",
  "/shared/supabase.js",
  "/shared/srs.js",
  "/shared/coach.js",
  "/shared/focus.js",
  "/shared/mic.js",
  "/shared/sync.js",
  "/shared/drills.js",
  "/shared/audio-guard.js",
  "/shared/shell.js",
  "/diary/index.html",
  "/data/yuque-daily-sentences.json",
  "/reading/reading.html",
  "/ielts/index.html"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        STATIC_ASSETS.map((u) =>
          fetch(new Request(u, { cache: "no-cache" }))
            .then((r) => (r && r.ok ? cache.put(u, r) : null))
            .catch(() => null)
        )
      )
    ).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (
    url.hostname.includes("supabase.co") ||
    url.hostname.includes("monitor.xiaohaixiong.com") ||
    url.hostname.includes("ailearn-api.xiaohaixiong.com") ||
    url.hostname.includes("workers.dev") ||
    url.pathname.startsWith("/api/")
  ) {
    return;
  }

  if (url.origin === self.location.origin && (url.pathname.startsWith("/reading/dict/") || url.pathname.startsWith("/icons/"))) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return resp;
        });
      })
    );
    return;
  }

  if (url.origin === self.location.origin) {
    // 使用 cache: "no-cache" 走 ETag 实时核验，绕开 GitHub Pages 默认 10 分钟 max-age=600 陈旧缓存！
    event.respondWith(
      fetch(req, { cache: "no-cache" })
        .then((resp) => {
          if (resp && resp.ok && !url.search.includes("nocache")) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return resp;
        })
        .catch(() => caches.match(req))
    );
  }
});
