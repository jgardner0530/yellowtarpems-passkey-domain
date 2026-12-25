const CACHE_VERSION = "yt-shell-v19";
const SHELL = ["/", "/index.html", "/workspace-opening.webp", "/yellow-tarp-logo.png", "/ruggedstack-brand-system.jpeg", "/app-icon-192.png", "/app-icon-1024.png"];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    await cache.addAll(SHELL);
    // Save the entry scripts/styles on first install, even if they loaded before
    // this worker controlled the page. The inline PDF worker is in this bundle.
    const entry = await cache.match("/index.html");
    const html = await entry.text();
    const assets = [...html.matchAll(/(?:src|href)=["']([^"']+)["']/g)]
      .map(match => new URL(match[1], self.location.origin))
      .filter(url => url.origin === self.location.origin && url.pathname.startsWith("/assets/"))
      .map(url => url.href);
    await cache.addAll([...new Set(assets)]);
  })());
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("yt-shell-") && key !== CACHE_VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// Promote only after the new app has opened and confirmed its compiled build.
self.addEventListener('message', event => {
  const {type, build} = event.data || {};
  if (type !== 'yt-apple-ready' || !Number.isSafeInteger(build) || build < 1) return;
  event.waitUntil((async () => {
    const name = 'yt-apple-stage-' + build;
    const stage = await caches.open(name);
    const entry = await stage.match('/?yt-update=' + build);
    if (!entry) return;
    const shell = await caches.open(CACHE_VERSION);
    for (const request of await stage.keys()) {
      if (new URL(request.url).pathname.startsWith('/assets/'))
        await shell.put(request, await stage.match(request));
    }
    await shell.put('/index.html', entry);
    await caches.delete(name);
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    const build = url.searchParams.get('yt-update');
    if ((url.pathname === '/' || url.pathname === '/index.html') && /^[1-9]\d*$/.test(build)) {
      event.respondWith((async () => {
        const staged = await caches.match('/?yt-update=' + build, {cacheName:'yt-apple-stage-' + build});
        if (staged) return staged;
        try { return await fetch(request); }
        catch { return (await caches.match('/index.html')) || Response.error(); }
      })());
      return;
    }
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Auxiliary pages must never replace the app's offline entry point.
          if (response.ok && (url.pathname === "/" || url.pathname === "/index.html")) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put("/index.html", copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match("/index.html");
          if (!cached) return Response.error();
          // Hosts can redirect /index.html to /. Navigation requests reject a
          // redirected Response returned by a worker; synthesize a clean one.
          return new Response(cached.body, {
            status: cached.status, statusText: cached.statusText, headers: cached.headers,
          });
        })
    );
    return;
  }

  if (url.pathname === "/workspace-opening.webp" || ["script", "style", "font", "image"].includes(request.destination)) {
    event.respondWith(
      caches.match(request, { ignoreVary: true }).then((cached) => cached || fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
        }
        return response;
      }))
    );
  }
});



self.addEventListener('push', (event) => {
  let payload;
  try { payload = event.data?.json(); } catch { /* Older or empty push */ }
  const text = (value, fallback) => typeof value === 'string' && value.trim() ? value.trim() : fallback;
  const route = payload?.data;
  const tag = route?.type === 'chat' && route.conversation_id
    ? 'chat-' + route.conversation_id
    : route?.notification_id ? 'alert-' + route.notification_id : undefined;
  event.waitUntil(self.registration.showNotification(text(payload?.title, 'Yellow Tarp EMS'), {
    body: text(payload?.body, 'Open Yellow Tarp EMS to review your updates.'),
    icon: '/app-icon-192.png', badge: '/yellow-tarp-logo.png', tag,
    data: { url: '/', update: route?.target_type === 'app-update' },
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (existing) {
      if (event.notification.data?.update) {
        await existing.focus();
        existing.postMessage({type:'app-update'});
        return;
      }
      return existing.focus();
    }
    return self.clients.openWindow(event.notification.data?.update ? '/?yt-show-update=1' : '/');
  })());
});
