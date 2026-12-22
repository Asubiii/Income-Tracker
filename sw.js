// GitHub lets phones reuse saved files for 10 minutes, which can show an old version of
// the site. This asks for the newest copy each time, and uses the saved one when offline.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const { method, url } = event.request;
  // The files in vendor are large and don't change, so they load the usual way.
  if (method !== 'GET' || !url.startsWith(self.registration.scope) || url.includes('/vendor/')) return;
  event.respondWith(newest(url));
});

async function newest(url) {
  const reply = await fetch(url, { cache: 'no-cache' }).catch(() => fetch(url, { cache: 'force-cache' }));
  // Without this the page itself would keep its copy for those 10 minutes and not ask again.
  const headers = new Headers(reply.headers);
  headers.set('cache-control', 'no-cache');
  return new Response(reply.body, { status: reply.status, statusText: reply.statusText, headers });
}
