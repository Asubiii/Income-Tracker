// Keeps an open site up to date: coming back to it loads a new version if there is one.

async function version() {
  try {
    const reply = await fetch(location.pathname, { method: 'HEAD', cache: 'no-store' });
    return reply.ok ? reply.headers.get('etag') : null;
  } catch {
    return null; // offline
  }
}

// "canReload" says whether reloading right now would lose anything.
export async function stayUpdated(canReload) {
  navigator.serviceWorker?.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  const loaded = await version();
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden || !loaded) return;
    const latest = await version();
    if (latest && latest !== loaded && canReload()) location.reload();
  });
}
