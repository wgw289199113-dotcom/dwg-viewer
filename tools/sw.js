// 离线缓存和自动更新。L 是全部文件和各自的 SHA-256；没变的文件从旧缓存里拿，只下载变了的
const V = 'dwg2-__VER__', L = __LIST__
const old = async () => (await caches.keys()).filter(k => k.startsWith('dwg') && k !== V)
const legacy = k => k.startsWith('dwg-') // 2026-12-25 之前的版本，页面自己不会换新
const right = async (r, h) => !!r && r.ok && [...new Uint8Array(await crypto.subtle.digest('SHA-256', await r.clone().arrayBuffer()))].map(x => x.toString(16).padStart(2, '0')).join('') === h
async function install() {
  const c = await caches.open(V), prev = await Promise.all((await old()).map(k => caches.open(k))), all = Object.entries(L)
  const one = async ([u, h]) => {
    if (await right(await c.match(u), h)) return // 上次下到一半的接着用
    for (const p of prev) { const r = await p.match(u); if (await right(r, h)) return c.put(u, r) }
    const r = await fetch(new Request(u, { cache: 'reload' }))
    if (!await right(r, h)) throw new Error('网站还没更新完，下次再试：' + u)
    await c.put(u, r)
  }
  await Promise.all([0, 1, 2].map(async () => { while (all.length) await one(all.shift()) }))
  if ((await old()).some(legacy)) await self.skipWaiting()
}
async function activate() {
  const ks = await old(), force = ks.some(legacy)
  await Promise.all(ks.map(k => caches.delete(k))); await self.clients.claim()
  if (force) for (const w of await self.clients.matchAll({ type: 'window' })) w.navigate(w.url.split('#')[0]).catch(() => {})
}
self.addEventListener('install', e => e.waitUntil(install()))
self.addEventListener('activate', e => e.waitUntil(activate()))
self.addEventListener('message', e => { if (e.data === 'go') self.skipWaiting() })
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return
  e.respondWith(caches.open(V).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request).catch(async x => { if (e.request.mode === 'navigate') return (await caches.match('./')) || Promise.reject(x); throw x })))
})
