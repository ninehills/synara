// Synara self-hosted PWA service worker.
// Only caches content-hashed static bundles under /assets/.
// Never intercepts /api/*, /ws*, /pair, /signed-out, or non-GET requests.

const ASSET_CACHE_NAME = "synara-assets-v1";

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("synara-assets-") && key !== ASSET_CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;

  const { pathname } = url;
  if (
    pathname.startsWith("/api/") ||
    pathname === "/ws" ||
    pathname.startsWith("/ws/") ||
    pathname === "/pair" ||
    pathname.startsWith("/pair/") ||
    pathname === "/signed-out" ||
    pathname.startsWith("/signed-out/")
  ) {
    return;
  }

  if (!pathname.startsWith("/assets/")) {
    return;
  }

  event.respondWith(
    caches.open(ASSET_CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok && response.type === "basic") {
        void cache.put(request, response.clone());
      }
      return response;
    }),
  );
});
