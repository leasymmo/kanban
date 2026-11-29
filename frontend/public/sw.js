const CACHE_NAME = 'kanban-cdh-v3';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Ne jamais mettre en cache les appels API REST ni le Service Worker lui-même
  if (url.pathname.includes('/api/') || url.pathname.endsWith('/sw.js')) return;

  // Navigation HTML : toujours contourner le cache HTTP navigateur (no-store) en conservant la gestion native des redirections
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req.url, { cache: 'no-store', credentials: 'same-origin', redirect: 'manual' })
        .then((res) => {
          if (res.type === 'opaqueredirect') {
            return res;
          }
          if (res.redirected && res.url) {
            return Response.redirect(res.url, 302);
          }
          const contentType = res.headers.get('content-type') || '';
          if (res.ok && contentType.includes('text/html')) {
            const clone = res.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put('./index.html', clone))
              .catch(() => {});
          }
          return res;
        })
        .catch(() =>
          caches
            .match('./index.html')
            .then((cached) => cached || caches.match(req) || caches.match('./') || Response.error())
        )
    );
    return;
  }

  // Assets statiques (JS, CSS, icônes) : stale-while-revalidate sans jamais mettre en cache une réponse HTML d'erreur
  if (url.pathname.includes('/assets/') || url.pathname.includes('/icons/')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const networkFetch = fetch(req)
          .then((res) => {
            const contentType = res.headers.get('content-type') || '';
            const isHtmlFallback = contentType.includes('text/html');
            if (res.ok && !isHtmlFallback) {
              const clone = res.clone();
              caches
                .open(CACHE_NAME)
                .then((cache) => cache.put(req, clone))
                .catch(() => {});
            }
            return res;
          })
          .catch(() => cached || Response.error());

        return cached || networkFetch;
      })
    );
  }
});
