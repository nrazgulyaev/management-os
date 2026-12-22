// Stage 5.I — Hand-rolled Service Worker for Arconique Development OS PWA.
// No Workbox; cache strategies are 3 short pure functions, IndexedDB queue
// is 6 helpers. Sensitive financial routes are explicitly excluded from
// caching to prevent leakage on a stolen device.

// v2: purge v1 caches (v1 served cached authenticated pages before the network).
// v3: purge v2 caches (v2 precached signed-in pages at install and kept them
// across sign-out).
const CACHE_VERSION = "arconique-v3";
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const DYNAMIC_CACHE = `${CACHE_VERSION}-dynamic`;
const PHOTO_QUEUE = "arconique-photo-queue";

// Public files only: the static cache survives sign-out, so it must never hold a
// page rendered for a signed-in user.
const STATIC_ASSETS = ["/manifest.json"];

// Routes that MUST NOT be cached (sensitive financial data).
const SENSITIVE_PATTERNS = [
  /\/api\/cron\//,
  /\/api\/offline-sync\//,
  /investor/i,
  /\/tax/i,
  /wallet/i,
  /payable/i,
  /receivable/i,
  /\/finance/i,
];

function isSensitive(url) {
  return SENSITIVE_PATTERNS.some((p) => p.test(url));
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) =>
      cache.addAll(STATIC_ASSETS).catch(() => {
        // Allow install to succeed even if some assets 404 in dev.
      }),
    ),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter(
            (k) => !k.startsWith(CACHE_VERSION) && k !== PHOTO_QUEUE,
          )
          .map((k) => caches.delete(k)),
      ),
    ),
  );
  self.clients.claim();
});

// Cached pages are not keyed by user. Drop them whenever the signed-in
// identity can change (sign-out POST, or a Supabase password/refresh token
// exchange on sign-in) so a shared device never shows the previous user's
// pages offline. The IndexedDB field-op/photo queues are NOT touched.
function isIdentityChange(request, url) {
  if (request.method !== "POST") return false;
  if (url.origin === self.location.origin && url.pathname === "/auth/sign-out") return true;
  return /\/auth\/v1\/(token|logout)$/.test(url.pathname);
}

function isPageRequest(request, url) {
  return (
    request.mode === "navigate" ||
    request.headers.get("RSC") === "1" ||
    url.searchParams.has("_rsc")
  );
}

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "CLEAR_USER_CACHE") {
    event.waitUntil(caches.delete(DYNAMIC_CACHE));
  }
  if (event.data && event.data.type === "CACHE_PAGE") {
    event.waitUntil(cachePageForOffline(event.data.url, event.data.assets || []));
  }
});

// The first visit to a page happens before the worker controls it (and in-app
// navigation only fetches RSC payloads), so the page asks for its own HTML and
// build assets to be stored; otherwise it would not open offline.
async function cachePageForOffline(pageUrl, assets) {
  const isOwn = (u) => new URL(u, self.location.origin).origin === self.location.origin;
  const statics = await caches.open(STATIC_CACHE);
  await Promise.all(
    assets
      .filter((u) => isOwn(u) && new URL(u).pathname.startsWith("/_next/static/"))
      .map(async (u) => {
        if (!(await statics.match(u))) await statics.add(u).catch(() => {});
      }),
  );
  if (!pageUrl || !isOwn(pageUrl) || isSensitive(pageUrl)) return;
  try {
    const response = await fetch(pageUrl, { credentials: "same-origin" });
    // A redirect means this is not the page (e.g. the session ended).
    if (response.ok && !response.redirected) {
      const cache = await caches.open(DYNAMIC_CACHE);
      await cache.put(pageUrl, response);
    }
  } catch (e) {
    // Offline: keep whatever is already cached.
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (isIdentityChange(request, url)) {
    event.waitUntil(caches.delete(DYNAMIC_CACHE));
    return;
  }
  if (request.method !== "GET") return;

  // Showing the sign-in page means the identity may change (session expired, a
  // different person about to sign in): drop the previous user's pages. Not on
  // a prefetch, and not offline (nobody can sign in then).
  if (
    url.origin === self.location.origin &&
    url.pathname === "/login" &&
    isPageRequest(request, url) &&
    !request.headers.get("Next-Router-Prefetch") &&
    self.navigator.onLine !== false
  ) {
    event.waitUntil(caches.delete(DYNAMIC_CACHE));
    return;
  }

  if (isSensitive(url.toString())) {
    // Network-only — never cache.
    return;
  }

  if (url.pathname.startsWith("/api/")) {
    event.respondWith(networkFirst(request, DYNAMIC_CACHE));
    return;
  }

  // Authenticated pages / RSC payloads: always the network when online; the
  // cached copy is only an offline fallback (never shown ahead of a fresh one).
  if (url.origin === self.location.origin && isPageRequest(request, url)) {
    event.respondWith(networkFirst(request, DYNAMIC_CACHE));
    return;
  }

  // Hashed build output is immutable and holds no user data.
  if (url.origin === self.location.origin && url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }

  // Other images can be user content: keep them in the cache sign-out clears.
  if (request.destination === "image" || request.destination === "font") {
    event.respondWith(cacheFirst(request, DYNAMIC_CACHE));
    return;
  }

  event.respondWith(staleWhileRevalidate(request, DYNAMIC_CACHE));
});

async function networkFirst(request, cacheName) {
  try {
    const response = await fetch(request);
    // Never file a followed redirect (e.g. the sign-in page) under this URL.
    if (response.ok && !response.redirected) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch (e) {
    const cached = await caches.match(request);
    if (cached) return cached;
    return new Response("Offline", { status: 503 });
  }
}

async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(cacheName);
    cache.put(request, response.clone());
  }
  return response;
}

async function staleWhileRevalidate(request, cacheName) {
  const cached = await caches.match(request);
  const fetchPromise = fetch(request)
    .then((response) => {
      if (response.ok) {
        // Clone synchronously: the original `response` is returned to the
        // caller below and its body becomes locked once consumed. Cloning
        // inside the async caches.open(...).then(...) chain ran AFTER the
        // lock and threw "Failed to clone Response: body is locked".
        const clone = response.clone();
        caches.open(cacheName).then((c) => c.put(request, clone));
      }
      return response;
    })
    .catch(() => null);
  return cached || (await fetchPromise) || new Response("Offline", { status: 503 });
}

// ---------------------------------------------------------------------------
// Background sync — drain offline queue
// ---------------------------------------------------------------------------

self.addEventListener("sync", (event) => {
  if (event.tag === "sync-offline-queue") {
    event.waitUntil(syncOfflineQueue());
  }
});

// Photos need the page's server-action session + the shared drain module, so the
// SW only wakes any open client(s) to drain; if none is open the photos stay
// safely in IndexedDB and drain on the next app open.
self.addEventListener("sync", (event) => {
  if (event.tag === "sync-offline-photos") {
    event.waitUntil(
      self.clients
        .matchAll({ type: "window", includeUncontrolled: true })
        .then((list) => {
          list.forEach((c) => c.postMessage({ type: "drain-photos" }));
        }),
    );
  }
});

async function syncOfflineQueue() {
  const db = await openOfflineDB();
  const items = await getQueueItems(db);
  for (const item of items) {
    // Field ops (inspection / punch, kind + no endpoint) need the page's server-action
    // session and ordering rules: they drain from the open page, never from here.
    if (!item.endpoint) continue;
    try {
      const response = await fetch(item.endpoint, {
        method: item.method,
        headers: {
          "Content-Type": "application/json",
          "X-Offline-Action-Id": item.id,
        },
        body: JSON.stringify(item.payload),
      });
      if (response.ok) {
        await deleteQueueItem(db, item.id);
      } else {
        await markQueueItemFailed(db, item.id, response.statusText);
      }
    } catch (e) {
      // Network still unavailable; leave for next sync.
    }
  }
}

function openOfflineDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("arconique-offline", 1);
    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains("queue")) {
        db.createObjectStore("queue", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("photos")) {
        db.createObjectStore("photos", { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function getQueueItems(db) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("queue", "readonly");
    const store = tx.objectStore("queue");
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function deleteQueueItem(db, id) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("queue", "readwrite");
    const store = tx.objectStore("queue");
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function markQueueItemFailed(db, id, reason) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("queue", "readwrite");
    const store = tx.objectStore("queue");
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const item = getReq.result;
      if (!item) return resolve();
      item.lastAttempt = new Date().toISOString();
      item.failures = (item.failures || 0) + 1;
      item.lastFailureReason = reason;
      store.put(item);
      resolve();
    };
    getReq.onerror = () => reject(getReq.error);
  });
}

// ---------------------------------------------------------------------------
// Push notifications
// ---------------------------------------------------------------------------

self.addEventListener("push", (event) => {
  if (!event.data) return;
  let data = {};
  try {
    data = event.data.json();
  } catch (e) {
    data = { title: "Arconique", body: event.data.text() };
  }
  const options = {
    body: data.body || "",
    icon: "/icons/icon-192x192.png",
    badge: "/icons/icon-96x96.png",
    data: data.data || {},
    tag: data.tag || "default",
    requireInteraction: data.severity === "critical",
  };
  event.waitUntil(self.registration.showNotification(data.title || "Arconique", options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/development-os/dashboard";
  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then((windowClients) => {
      const matching = windowClients.find((c) => c.url === url);
      if (matching) return matching.focus();
      return self.clients.openWindow(url);
    }),
  );
});
