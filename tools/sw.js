const V = 'dwg-__VER__', L = __LIST__
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(L.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())))
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('dwg-') && x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())))
self.addEventListener('fetch', e => { if (e.request.method === 'GET' && new URL(e.request.url).origin === location.origin) e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request).catch(x => { if (e.request.mode === 'navigate') return caches.match('./'); throw x }))) })
