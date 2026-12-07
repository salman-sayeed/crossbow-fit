// CF Admin service worker. Keep it small.
// Caches ONLY the offline page, icons and hashed build assets (/_astro/*).
// Never caches pages (they hold order/customer data) or /api/* responses.
// Bump VERSION when the precache list or this logic changes.
const VERSION = "v2";
const SHELL = `cf-admin-shell-${VERSION}`;
const ASSETS = `cf-admin-assets-${VERSION}`;
const PRECACHE = ["/offline.html", "/favicon.svg", "/icon-192.png", "/manifest.webmanifest"];
const MAX_ASSETS = 80;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("cf-admin-") && k !== SHELL && k !== ASSETS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** A response we may store: same-origin, 200, not bounced to a login (Cloudflare Access or /login). */
const storable = (res) => res && res.ok && res.type === "basic" && !res.redirected;

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // straight to the network, never cached

  // Pages: network only (no-store), the offline page when the network is down.
  if (req.mode === "navigate") {
    event.respondWith(fetch(req).catch(() => caches.match("/offline.html", { cacheName: SHELL })));
    return;
  }

  // Hashed build files never change under the same name: cache first.
  if (url.pathname.startsWith("/_astro/")) {
    event.respondWith(
      caches.open(ASSETS).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (storable(res)) {
          await cache.put(req, res.clone());
          const keys = await cache.keys();
          for (const k of keys.slice(0, Math.max(0, keys.length - MAX_ASSETS))) await cache.delete(k);
        }
        return res;
      }),
    );
    return;
  }

  // Precached shell files (icons, manifest): network first, cache when offline.
  if (PRECACHE.includes(url.pathname)) {
    event.respondWith(fetch(req).catch(() => caches.match(req, { cacheName: SHELL })));
  }
});

// ---- Push notifications (payload built by core/src/push/notify.ts: { title, body, url, tag }) ----
self.addEventListener("push", (event) => {
  let msg = {};
  try { msg = event.data ? event.data.json() : {}; } catch { msg = { body: event.data ? event.data.text() : "" }; }
  const url = typeof msg.url === "string" && msg.url.startsWith("/") ? msg.url : "/";
  event.waitUntil(
    self.registration.showNotification(msg.title || "CF Admin", {
      body: msg.body || "",
      tag: msg.tag || undefined,
      renotify: Boolean(msg.tag),
      icon: "/icon-192.png",
      badge: "/favicon-32.png",
      data: { url },
    }),
  );
});

// Open (or focus) the admin at the notification's page.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const same = wins.find((w) => w.url === target) || wins.find((w) => new URL(w.url).origin === self.location.origin);
      if (same) {
        await same.focus();
        if (same.url !== target && "navigate" in same) await same.navigate(target).catch(() => {});
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});

// The browser replaced the subscription: send the new one (same device name is kept on the next visit).
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const key = event.oldSubscription?.options?.applicationServerKey;
      const sub = event.newSubscription || (key ? await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }) : null);
      if (!sub) return;
      await fetch("/api/push/subscriptions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...sub.toJSON(), label: null }),
      }).catch(() => {});
    })(),
  );
});
