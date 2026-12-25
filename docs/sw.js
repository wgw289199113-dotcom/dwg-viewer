// 离线缓存和自动更新。L 是全部文件和各自的 SHA-256；没变的文件从旧缓存里拿，只下载变了的
const V = 'dwg2-78fdb908a471', L = {"./assets/cad-simple-viewer-AcApSimpleUiChrome-GTANHyKF-Db0aPLTU.js":"88dfc0f05f9a9d74cfcf41c079a9847acdecc3b5b65dd9ca8231324c6de22b9d","./assets/cad-simple-viewer-AcApStretchPreviewJig-D_3SRiDd-BxBkzaZ5.js":"c1d50ec64bad1f6a6175fcb6a8f4fecbd8612059965f1cd93f80df7dbfc21952","./assets/index-BsQllGPh.css":"0c221bc686aa4d097b62aea36d37f4d6bd6917c1065d43724a0b8ab69f51e755","./assets/index-DbPNNlU5.js":"0acae3bee030bb76c93c3f30bd7b514ebd0c99c0c556bc13dad494f85e7f31d8","./assets/libredwg-parser-worker.js":"10cdf12d61744e3b71679e8402559eda43378a577c246fb7a809130ca86646f8","./assets/libredwg-web.wasm":"d86d9af81f6f6e88b07470e5eaf369c39a6d447cc0788b923bf12988036c77a4","./assets/lite-yV-pOz7Y.js":"75fbdcaca237fd827d8d685b8e5ea222cd9b14d66e846b7d8d74ac6515ac63e0","./assets/mtext-renderer-worker.js":"8be41ee2d68227a596a547a4ffb1feae686ff59f0ce2eef11e9729853e2aed39","./cad-data/fonts/Arimo.ttf":"dd5eb985173ed4de26c12fe10032fd7df4a4fc826a8f1bea60fb0dcb85641040","./cad-data/fonts/NotoSansSC.ttf":"77447028715aad2ab74e107ac6f9e32502875c1f6c0d12ad0ce53f6676b9e859","./cad-data/fonts/fonts.json":"5502fdb5565d0f9484b9b8c2ccc4559d12b017b76c2616cade06569301ec1e90","./full.html":"bbdb580c8ac14e080b56a4b49e8fc701547912b3233db310b0dc6375dc665394","./icon-180.png":"8a476d6e7613a521f3e42610e65423939d2eb6375d0c602ab247a98c9db5c22b","./icon-512.png":"1ba75b45576ee3293940a00e7046b82aaee78b5aa6a10211459c13546df515d3","./index.html":"303398cd40be47388eef266f7bf3a8f6ee12d47d16c51b282ea6ced3eb5c0a84","./install.html":"087504be2f069d2b771986f9adfb0786e5a3c8f03bbb7c5fe747beb9139ea8b9","./manifest.webmanifest":"bc0189b4a272247943cbbfb62935b4d69cae3106270eeaee79e15516f38feaf2","./open-dwg-full.shortcut":"8b3c0cc7dc85b6050dfe0fa5873e4dbf1f625d358a49b4aa88e7792f2551062d","./open-dwg.shortcut":"ddb34b5ec6c328b5e3a8e57cc4b36a392ad21a3d618386d34a1e2a00d0057973","./":"303398cd40be47388eef266f7bf3a8f6ee12d47d16c51b282ea6ced3eb5c0a84"}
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
