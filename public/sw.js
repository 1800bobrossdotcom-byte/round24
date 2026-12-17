/* Round24 service worker.
   1. Web Push: a system notification for each push; tapping it opens the app
      at the right tab. Payload (from the push-send edge function):
      { title, body, tag, url, tab, priority }.
   2. Offline start: the installed app opens with no signal. Pages are
      network-first (a deploy shows up on the next open), falling back to the
      last app shell; the hashed build files are cache-first; icons and fonts
      refresh in the background. Only this origin's GETs are touched: Supabase
      calls, uploads and everything cross-origin go straight to the network,
      and the app's own offline queue still holds timers and receipts.
   A white-label build registers /sw.js?brand=<id>&name=<app name>, so its
   notifications carry its own name and icon. */
const params = new URL(self.location.href).searchParams;
const BRAND = /^[a-z0-9-]+$/.test(params.get('brand') || '') ? params.get('brand') : 'round24';
const APP_NAME = (params.get('name') || '').slice(0, 40) || 'Round24';
const ICON = BRAND === 'round24' ? '/icon-192.png' : `/brands/${BRAND}/icon-192.png`;

const SHELL = 'shell-v1';          // the last good index.html, served when offline
const ASSETS = 'assets-v1';        // /assets/* (content-hashed, never change)
const STATIC = 'static-v1';        // icons, fonts, the manifest
const KEEP = [SHELL, ASSETS, STATIC];
const MAX_ASSETS = 120;            // each deploy adds files; drop the oldest past this

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    try { const c = await caches.open(SHELL); await c.add(new Request('/', { cache: 'reload' })); } catch { /* offline install: next visit fills it */ }
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  const names = await caches.keys();
  await Promise.all(names.filter((n) => !KEEP.includes(n)).map((n) => caches.delete(n)));
  await self.clients.claim();
})()));

const okToCache = (res) => res && res.ok && res.type === 'basic';

async function trim(cacheName, max) {
  const c = await caches.open(cacheName);
  const keys = await c.keys();
  for (let i = 0; i < keys.length - max; i++) await c.delete(keys[i]);
}

async function pageFirst(event) {
  try {
    const res = await fetch(event.request);
    if (okToCache(res) && (res.headers.get('content-type') || '').includes('text/html')) {
      const copy = res.clone();
      event.waitUntil(caches.open(SHELL).then((c) => c.put('/', copy)).then(() => trim(ASSETS, MAX_ASSETS)));
    }
    return res;
  } catch (err) {
    const shell = await caches.match('/', { cacheName: SHELL });
    if (shell) return shell;
    throw err;
  }
}

async function cacheFirst(event) {
  const hit = await caches.match(event.request, { cacheName: ASSETS });
  if (hit) return hit;
  const res = await fetch(event.request);
  if (okToCache(res)) { const copy = res.clone(); event.waitUntil(caches.open(ASSETS).then((c) => c.put(event.request, copy))); }
  return res;
}

async function refreshInBackground(event) {
  const hit = await caches.match(event.request, { cacheName: STATIC });
  const net = fetch(event.request).then((res) => {
    if (okToCache(res)) { const copy = res.clone(); caches.open(STATIC).then((c) => c.put(event.request, copy)); }
    return res;
  });
  if (hit) { event.waitUntil(net.catch(() => {})); return hit; }
  return net;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;           // Supabase, Google, fonts CDN: untouched
  if (req.mode === 'navigate') {
    // the app's own pages only; legal pages and other files just load
    if (/\.[a-z0-9]+$/i.test(url.pathname)) return;
    event.respondWith(pageFirst(event));
    return;
  }
  if (url.pathname.startsWith('/assets/')) { event.respondWith(cacheFirst(event)); return; }
  if (/\.(png|svg|ico|woff2|webmanifest)$/i.test(url.pathname)) { event.respondWith(refreshInBackground(event)); return; }
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; }
  catch { data = { title: APP_NAME, body: event.data ? event.data.text() : '' }; }
  const urgent = data.priority === 'urgent';
  const options = {
    body: data.body || '',
    icon: ICON,
    badge: ICON,
    tag: data.tag || undefined,          // same tag → replaces, never stacks duplicates
    renotify: !!data.tag,
    requireInteraction: urgent,          // an urgent job stays on screen until acted on
    vibrate: urgent ? [80, 40, 80] : [40],
    data: { url: data.url || '/', tab: data.tab || null },
  };
  event.waitUntil((async () => {
    if (!urgent) {
      // the app is in front → the in-app toast and feed already show it; a
      // system banner on top would be noise (Chrome allows skipping when focused)
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (wins.some((c) => c.visibilityState === 'visible' && c.focused)) return;
    }
    await self.registration.showNotification(data.title || APP_NAME, options);
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const client = list.find((c) => 'focus' in c);
      if (client) {
        // navigate() only works on clients this worker controls; fall back to a plain focus
        const nav = typeof client.navigate === 'function' ? client.navigate(url).catch(() => client) : Promise.resolve(client);
        return nav.then((c) => (c || client).focus());
      }
      return self.clients.openWindow(url);
    }),
  );
});
