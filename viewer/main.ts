import './gl'
import { AcApDocManager, AcApI18n, AcApSettingManager, AcEdOpenMode, MEASUREMENT_LENGTH_FORMAT_OPTIONS, setMeasurementUnitOverride } from '@mlightcad/cad-simple-viewer'
import { AcDbDatabaseConverterManager, AcDbFileType, AcDbLinearUnits, acdbHostApplicationServices } from '@mlightcad/data-model'
import { AcDbLibreDwgConverter } from '@mlightcad/libredwg-converter'
import { fixInheritedLineMaterials, liftDarkColors } from './fixes'
import { measureThroughViewports } from './paper'
import * as M from './marks'
import type { Mark, P } from './marks'
import * as store from './store'
import * as inc from './incoming'
import { indexCentres, setup } from './snap'
import type { Hit } from './snap'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const at = (p: string) => new URL(p, document.baseURI).href
declare const __BUILD__: string
const pref = (k: string, d: string) => localStorage.getItem('dwg.' + k) ?? d
const keep = (k: string, v: string) => localStorage.setItem('dwg.' + k, v)
const say = (s: string) => { $('msg').querySelector('p')!.textContent = s; $<HTMLDialogElement>('msg').showModal() }

// ---------- 引擎（和电脑版同一套） ----------
AcApSettingManager.configure({ storageKey: 'dwg.engine', defaults: { isShowCommandLine: false, isShowCoordinate: false, isShowViewCubeCompass: false, isShowStats: false, isShowToolbar: false, isShowRibbon: false, isShowShortCutToolbar: false } } as any)
AcDbDatabaseConverterManager.instance.register(AcDbFileType.DWG, new AcDbLibreDwgConverter({ convertByEntityType: false, useWorker: true, parserWorkerUrl: at('assets/libredwg-parser-worker.js') }))
AcApI18n.setCurrentLocale('zh' as any)
AcApDocManager.createInstance({
  container: $('cad'), autoResize: true, baseUrl: at('cad-data/'), useMainThreadDraw: true, simpleUi: false, notificationCenter: false, builtinOpenFileDialog: false,
  webworkerFileUrls: { mtextRender: at('assets/mtext-renderer-worker.js'), dwgParser: at('assets/libredwg-parser-worker.js') }
} as any)
const cad = AcApDocManager.instance
const db = () => cad.curDocument.database as any
type OpenTiming = { start: number; parsed?: number; read?: number; drawn?: number }
let openTiming: OpenTiming | null = null
const converters = AcDbDatabaseConverterManager.instance
for (const type of [AcDbFileType.DWG, AcDbFileType.DXF]) {
  const converter = converters.get(type)
  if (!converter) continue
  const read = converter.read
  converter.read = (data, database, options) => read.call(converter, data, database, {
    ...options,
    progress: async (pct, stage, status, detail) => {
      if (openTiming && stage === 'PARSE') {
        if (status === 'START') openTiming.start = performance.now()
        if (status === 'END') openTiming.parsed = performance.now()
      }
      return options?.progress?.(pct, stage, status, detail)
    }
  })
}
cad.events.documentRead.addEventListener(() => { if (openTiming) openTiming.read = performance.now() })
cad.events.initialSceneReady.addEventListener(() => { if (openTiming) openTiming.drawn = performance.now() })
fixInheritedLineMaterials(cad.curView)
measureThroughViewports(() => cad.curView)
MEASUREMENT_LENGTH_FORMAT_OPTIONS.showApproximate = false

// ---------- 状态 ----------
let rec: store.Rec | null = null, opened = false, layoutName = 'Model', tool = 'view', origUnits = 0
let unit = pref('unit', 'mm'), dark = pref('black', '1') === '1'
let saveTimer = 0, used = false, opening = false
const box = (cx: number, cy: number, w: number, h: number) => ({ min: { x: cx - w / 2, y: cy - h / 2 }, max: { x: cx + w / 2, y: cy + h / 2 }, center: { x: cx, y: cy }, size: { x: w, y: h }, getCenter: (t: any) => t.set(cx, cy), getSize: (t: any) => t.set(w, h) }) as any
const area = () => { const r = $('cad').getBoundingClientRect(), v = cad.curView, a = v.screenToWorld({ x: 0, y: r.height }), b = v.screenToWorld({ x: r.width, y: 0 }); return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, w: b.x - a.x, h: b.y - a.y } }
const look = (c: { cx: number; cy: number; w: number; h: number }) => cad.curView.zoomTo(box(c.cx, c.cy, c.w, c.h), 1)
function remember() {
  clearTimeout(saveTimer)
  saveTimer = window.setTimeout(flush, 500)
}
async function flush() {
  clearTimeout(saveTimer)
  if (!rec || !opened) return
  const c = area(); rec.marks = JSON.parse(JSON.stringify(M.marks)); rec.view = [c.cx, c.cy, c.w, c.h]; rec.layout = layoutName
  try { await store.save(rec) } catch (e) { console.warn('没存上', e) }
}
addEventListener('pagehide', flush); document.addEventListener('visibilitychange', () => { if (document.hidden) flush() })
M.start(cad, document.getElementById('marks') as any, { layout: () => layoutName, light: () => !dark, changed: () => { remember(); buttons() } })

// ---------- 单位和底色 ----------
function applyUnits() {
  const d = db(), src = rec?.src ?? 0
  // 图纸没写单位时按 MEASUREMENT 猜：0 英制，1 公制
  d.insunits = src || origUnits || (d.measurement === 0 ? 1 : 4)
  setMeasurementUnitOverride(unit === 'in'
    ? { lengthUnit: 1, lunits: AcDbLinearUnits.Fractional, luprec: 4 }
    : { lengthUnit: 4, lunits: AcDbLinearUnits.Decimal, luprec: 1 })
  if (opened) buttons()
  M.redraw()
}
const showUnit = () => document.querySelectorAll<HTMLElement>('#unit b').forEach(b => b.classList.toggle('on', b.dataset.u === unit))
$('unit').onclick = () => { unit = unit === 'mm' ? 'in' : 'mm'; keep('unit', unit); showUnit(); if (opened) applyUnits() }
showUnit()
const applyBg = () => { cad.curView.backgroundColor = dark ? 0x000000 : 0xffffff; liftDarkColors(dark, cad.curView); M.redraw() }

// ---------- 打开 ----------
async function open(name: string, buf: ArrayBuffer, saved?: store.Rec) {
  if (opening) return false
  if (!inc.isDrawing(buf, name)) { say('这个文件不是 DWG 或 DXF 图纸。\n如果是从微信来的，请等它下载完再打开。'); return false }
  opening = true
  let why = ''
  const onFail = (e: any) => { why = String(e.error?.message ?? e.error ?? e.phase) }
  cad.events.openFailed.addEventListener(onFail)
  try {
    await flush()
    $('busy').hidden = false
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const started = performance.now()
    const id = saved?.id ?? await store.hash(buf), old = saved ?? await store.get(id).catch(() => undefined)
    const next: store.Rec = { ...old, id, name, size: buf.byteLength, time: Date.now() }
    // 先存副本再解析：大图万一让系统关掉页面，重开后还能在列表里找到
    const kept = await store.save(next, old ? undefined : buf).then(() => true, () => { say('手机存储空间不够，这张图能看，但不会留在最近列表里。'); return false })
    performance.clearMeasures('开图/本地副本')
    performance.measure('开图/本地副本', { start: started, end: performance.now() })
    // 换图时整页重来：引擎不会把上一张的内存还干净，连开几张手机会闪退
    if (used && kept) { sessionStorage.setItem('next', id); (cad.curView.canvas.getContext('webgl2') as any)?.getExtension('WEBGL_lose_context')?.loseContext(); location.reload(); await new Promise(() => {}) }
    used = true
    if (kept) localStorage.setItem('dwg.opening', name)
    stopGesture(); setFirst(null); opened = false; M.load([])
    performance.clearMeasures('开图/解析')
    performance.clearMeasures('开图/建图元')
    performance.clearMeasures('开图/出图')
    const timing: OpenTiming = { start: performance.now() }
    openTiming = timing
    // 大 DXF 减少小批次通知，让解析器与渲染队列少调度几千次。
    const largeDxf = /\.dxf$/i.test(name) && buf.byteLength >= 1024 * 1024
    const ok = await cad.openDocument(name, buf, {
      mode: AcEdOpenMode.Write, progressiveRendering: false, ...(largeDxf ? { minimumChunkSize: 128 } : {})
    })
    if (!ok) throw new Error(why || '无法识别')
    await cad.curView.waitUntilIdle(90000)
    const { start, parsed, read, drawn } = timing
    if (parsed !== undefined) performance.measure('开图/解析', { start, end: parsed })
    if (parsed !== undefined && read !== undefined) performance.measure('开图/建图元', { start: parsed, end: read })
    if (read !== undefined) performance.measure('开图/出图', { start: read, end: drawn ?? performance.now() })
    rec = next; opened = true; origUnits = db().insunits ?? 0
    layoutName = currentLayout(); showPlotOnly(layoutName !== 'Model')
    applyUnits(); applyBg()
    if (old?.layout && old.layout !== layoutName && layouts().includes(old.layout)) await goLayout(old.layout)
    else fit()
    if (old?.view?.every(Number.isFinite)) { const [cx, cy, w, h] = old.view; look({ cx, cy, w, h }) }
    M.load((old?.marks as Mark[]) ?? [])
    $('name').textContent = name; $('welcome').hidden = true; setTool('view')
    setTimeout(() => { if (opened) indexCentres(db()) }, 300)
    return true
  } catch (e: any) {
    say(`这张图打不开：${name}\n\n${e.message ?? e}`); $('welcome').hidden = false; recents()
    return false
  } finally { opening = false; openTiming = null; localStorage.removeItem('dwg.opening'); cad.events.openFailed.removeEventListener(onFail); $('busy').hidden = true }
}
$('open').onclick = () => $('file').click()
$<HTMLInputElement>('file').onchange = async e => {
  const i = e.target as HTMLInputElement, f = i.files?.[0]; if (!f) return
  $('busy').hidden = false
  const buf = await inc.read(f); $('busy').hidden = true
  buf ? await open(f.name, buf) : say('手机没能读出这个文件。\n如果它还在云端，请先在「文件」里点一下让它下载完，再打开。')
  i.value = ''
}
const NOPE = '剪贴板里没有图纸。\n\n先在微信里点开图纸，选「用其他应用打开」，再点「DWG看图全屏」，然后回到这里粘贴。\n\n（版本 ' + __BUILD__ + '）'
const canPaste = !!navigator.clipboard?.readText
$('paste').hidden = !canPaste
$('paste').onclick = $('again').onclick = async () => {
  $('again').hidden = true
  let r: Awaited<ReturnType<typeof inc.fromClipboard>>
  try { r = await inc.fromClipboard() } catch { return }
  r.got ? await open(r.got.name, r.got.buf) : say(r.size > 5000 ? `剪贴板里的图纸不完整（${Math.round(r.size / 1000)} KB），请从微信再送一次。` : NOPE)
}
// 桌面图标打开时，从微信跳回来可能还停在上一张图：给一个打开新图的按钮，动一下图就收起
if (canPaste && (matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone)) {
  document.addEventListener('visibilitychange', () => { if (!document.hidden) $('again').hidden = !opened || !$('welcome').hidden })
  $('stage').addEventListener('pointerdown', () => { $('again').hidden = true }, true)
}
addEventListener('paste', async e => { if ((e.target as HTMLElement).tagName === 'TEXTAREA') return; e.preventDefault(); const g = await inc.fromTransfer(e.clipboardData); g ? open(g.name, g.buf) : say(NOPE) })
addEventListener('dragover', e => e.preventDefault())
addEventListener('drop', async e => { e.preventDefault(); const g = await inc.fromTransfer(e.dataTransfer); if (g) open(g.name, g.buf) })
$('home').onclick = async () => { $('again').hidden = true; await flush(); await recents(); $('welcome').hidden = false; settle() }
async function recents() {
  const l = await store.list().catch(() => [])
  ;(document.querySelector('#welcome h2') as HTMLElement).hidden = !l.length
  $('recent').replaceChildren(...l.map(r => {
    const li = document.createElement('li'), b = document.createElement('button'), s = document.createElement('span'), d = document.createElement('small'), x = document.createElement('button')
    s.textContent = r.name; d.textContent = `${new Date(r.time).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}　${(r.size / 1048576).toFixed(1)} MB`
    b.append(s, d); b.onclick = async () => { if (opened && rec?.id === r.id) { $('welcome').hidden = true; return } const buf = await store.data(r.id); buf ? open(r.name, buf, r) : say('这张图的副本不见了，请重新从微信打开。') }
    x.className = 'x'; x.textContent = '×'; x.setAttribute('aria-label', '从列表移除')
    x.onclick = async () => { if (x.textContent === '×') { x.textContent = '删?'; setTimeout(() => { x.textContent = '×' }, 2500); return } if (rec?.id === r.id) { rec = null; opened = false } await store.drop(r.id); recents() }
    li.append(b, x); return li
  }))
}

// ---------- 布局页 ----------
function layouts() { const o: { n: string; k: number }[] = []; for (const l of db().objects.layout.newIterator()) o.push({ n: l.layoutName, k: l.tabOrder ?? 0 }); return o.sort((a, b) => a.k - b.k).map(x => x.n) }
function currentLayout() { for (const l of db().objects.layout.newIterator()) if (l.blockTableRecordId === cad.curView.activeLayoutBtrId) return l.layoutName as string; return 'Model' }
const hiddenLayers = new Set<any>()
function showPlotOnly(on: boolean) {
  const set = (l: any, off: boolean) => { l.isOff = off; (cad.curView as any).updateLayer(l, { isOff: off }) }
  hiddenLayers.forEach(l => set(l, false)); hiddenLayers.clear()
  if (on) for (const l of db().tables.layerTable.newIterator()) if (!l.isOff && !l.isPlottable) { hiddenLayers.add(l); set(l, true) }
}
async function goLayout(n: string) {
  if (n === layoutName) return
  stopGesture(); setFirst(null); M.pick(null); buttons()
  $('busy').hidden = false
  try {
    showPlotOnly(n !== 'Model'); (acdbHostApplicationServices() as any).layoutManager.setCurrentLayout(n)
    await cad.curView.waitUntilIdle(20000); layoutName = n; M.pick(null); applyBg(); fit(); remember()
  } finally { $('busy').hidden = true }
}
const fit = () => { cad.curView.zoomToFitDrawing(); if (layoutName !== 'Model') { const c = area(); look({ ...c, w: c.w * 1.1, h: c.h * 1.1 }) } }

// ---------- 更多 ----------
$('more').onclick = () => {
  const s = $<HTMLDialogElement>('sheet'), src = rec?.src ?? 0
  const group = (title: string, items: [string, boolean, () => void][]) => { const h = document.createElement('h3'), d = document.createElement('div'); h.textContent = title; d.append(...items.map(([t, on, f]) => { const b = document.createElement('button'); b.textContent = t; b.classList.toggle('on', on); b.onclick = () => { s.close(); f() }; return b })); return [h, d] }
  const setSrc = (n: number) => () => { rec!.src = n; applyUnits(); remember() }
  const ls = layouts()
  s.replaceChildren(
    ...(ls.length > 1 ? group('页面', ls.map(n => [n === 'Model' ? '模型' : n, n === layoutName, () => goLayout(n)])) : []),
    ...group('图纸本身的单位（尺寸不对时再改）', [['自动', !src, setSrc(0)], ['毫米', src === 4, setSrc(4)], ['英寸', src === 1, setSrc(1)]]),
    ...group('底色', [['黑', dark, () => { dark = true; keep('black', '1'); applyBg() }], ['白', !dark, () => { dark = false; keep('black', '0'); applyBg() }]]),
    ...group('其他', [['发送画面图片', false, shot], ['清除全部标记', false, () => { if (M.marks.length) { M.snap(); M.marks.length = 0; M.pick(null); M.done() } }]]))
  s.showModal()
}
for (const id of ['sheet', 'msg']) $(id).addEventListener('click', e => { if (e.target === e.currentTarget) (e.currentTarget as HTMLDialogElement).close() })
async function shot() {
  M.pick(null); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
  const c = cad.curView.canvas, o = document.createElement('canvas'), x = o.getContext('2d')!, r = $('cad').getBoundingClientRect()
  o.width = c.width; o.height = c.height; x.drawImage(c, 0, 0)
  const g = document.getElementById('marks')!.cloneNode(true) as SVGElement; g.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); g.setAttribute('width', String(c.width)); g.setAttribute('height', String(c.height)); g.setAttribute('viewBox', `0 0 ${r.width} ${r.height}`)
  const im = new Image(); im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(g)); await im.decode(); x.drawImage(im, 0, 0, o.width, o.height)
  const file = new File([await new Promise<Blob>(k => o.toBlob(b => k(b!), 'image/png'))], $('name').textContent!.replace(/\.\w+$/, '') + '.png', { type: 'image/png' })
  if (navigator.canShare?.({ files: [file] })) navigator.share({ files: [file] }).catch(() => {})
  else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 9000) }
}

// ---------- 工具 ----------
let miss = false
let tint: M.Tint = pref('tint', 'red') === 'blue' ? 'blue' : 'red'
let first: Hit | null = null, lesson = +pref('lesson', '0')
let snapping = pref('snap', '1') === '1'
const { snapAt, around, pair, px } = setup(() => cad.curView)
const pointAt = (s: P, r?: number, give?: number): Hit => snapping ? snapAt(s, r, give) : { p: W(s), type: '' }
const measurePair = (a: Hit, b: Hit, exact: boolean) => snapping ? pair(a, b, exact) : { a: a.p, b }
const showPin = (p: P | null) => M.setPin(p, snapping)
/** 底下那一条：现在该干什么、量出多少、怎么改 */
function buttons() {
  document.querySelectorAll<HTMLElement>('#tools [data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === tool))
  const m = M.picked, d = (M.live?.k === 'dim' ? M.live : m?.k === 'dim' ? m : null) as any
  $('val').textContent = d ? M.label(d) : ''
  $('hint').textContent = !opened ? '' : d ? (d !== m ? '松手就量好' : lesson < 4 ? '拖圆点改位置，拖数字挪开' : '') : m ? '' :
    tool === 'dim' ? (!snapping ? (first ? '已定第一点，再点第二点' : '点任意位置定点，双指移图') : miss ? '这里没有点，靠近线或角再点' : first ? (first.type ? `已吸住${first.type === "线上" ? "这条线" : first.type}，再点第二个点` : "这里没吸到点，再点第二个点") : '点图上的角或线，滑动手指找点，双指移图') : tool === 'ink' ? '单指写画，双指移动缩放' : tool === 'text' ? '点一下要放字的位置' : ''
  $('snap').hidden = !opened || tool !== 'dim'
  $('snap').textContent = snapping ? '吸附 开' : '吸附 关'
  $('snap').setAttribute('aria-checked', String(snapping))
  $('del').hidden = !m; $('redo').hidden = !(tool === 'dim' && first && !m)
  // 两点既不平也不直时，才需要选量哪个方向
  const u = d ? px() : 1; $('dir').hidden = !(m && d === m && Math.abs(d.a.x - d.b.x) > 2 * u && Math.abs(d.a.y - d.b.y) > 2 * u)
  document.querySelectorAll<HTMLElement>('#dir button').forEach(b => b.classList.toggle('on', b.dataset.d === (d?.dir ?? '')))
  const tinted = m && m.k !== 'dim' ? m : null; $('tint').hidden = !opened || !(tinted || (!m && (tool === 'ink' || tool === 'text')))
  document.querySelectorAll<HTMLElement>('#tint button').forEach(b => { const on = b.dataset.c === (tinted ? tinted.c ?? 'red' : tint); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)) })
  $('act').hidden = !$('val').textContent && !$('hint').textContent && !m
}
function setFirst(h: Hit | null) { first = h; showPin(h?.p ?? null); M.setLive(null) }
function setTool(t: string) { tool = t; miss = false; setFirst(null); M.setCross(null); M.pick(null); $('loupe').hidden = true; buttons() }
document.querySelectorAll<HTMLElement>('#dir button').forEach(b => (b.onclick = () => { const m = M.picked; if (m?.k !== 'dim') return; M.snap(); m.dir = (b.dataset.d || undefined) as any; m.at = M.place(m); M.done() }))
document.querySelectorAll<HTMLElement>('#tint button').forEach(b => (b.onclick = () => {
  const m = M.picked; tint = b.dataset.c as M.Tint; keep('tint', tint)
  if (m && m.k !== 'dim' && (m.c ?? 'red') !== tint) { M.snap(); m.c = tint; M.done() }
  buttons()
}))
$('redo').onclick = () => { setFirst(null); buttons() }
$('snap').onclick = () => {
  stopGesture()
  snapping = !snapping; keep('snap', snapping ? '1' : '0')
  miss = false; showPin(first?.p ?? null); buttons()
}
document.querySelectorAll<HTMLElement>('#tools [data-t]').forEach(b => (b.onclick = () => opened && setTool(b.dataset.t!)))
$('undo').onclick = () => { first ? setFirst(null) : M.undo(); buttons() }
$('fit').onclick = () => { if (opened) { fit(); remember() } }
$('del').onclick = () => { if (M.picked) M.remove(M.picked) }

// ---------- 放大镜 ----------
const lens = $<HTMLCanvasElement>('loupe'), lx = lens.getContext('2d')!
function loupe(finger: P, target: P, c: Hit) {
  const v = cad.curView, s = v.worldToScreen(c.p), cv = v.canvas, r = $('cad').getBoundingClientRect(), kx = cv.width / r.width, ky = cv.height / r.height
  lens.hidden = false
  // 优先放在上方，空间不够就换边。候选框夹到图纸区内再检查遮挡。
  const size = Math.min(150, r.width - 8, r.height - 8), gap = 40, Z = 3, half = size / Z / 2
  lens.style.width = lens.style.height = size + 'px'
  const choices = [
    { x: finger.x - size / 2, y: Math.min(finger.y, target.y) - gap - size },
    { x: Math.max(finger.x, target.x) + gap, y: finger.y - size / 2 },
    { x: Math.min(finger.x, target.x) - gap - size, y: finger.y - size / 2 },
    { x: finger.x - size / 2, y: Math.max(finger.y, target.y) + gap }
  ].map(p => ({ x: Math.max(4, Math.min(r.width - size - 4, p.x)), y: Math.max(4, Math.min(r.height - size - 4, p.y)) }))
  const clearance = (p: P, q: P) => Math.hypot(Math.max(p.x - q.x, q.x - p.x - size, 0), Math.max(p.y - q.y, q.y - p.y - size, 0))
  const safe = choices.find(p => clearance(p, finger) >= gap - .5 && clearance(p, target) >= 12)
  const spot = safe ?? choices.reduce((a, b) => clearance(a, finger) >= clearance(b, finger) ? a : b)
  lens.style.left = spot.x + 'px'; lens.style.top = spot.y + 'px'
  // 十字是手指对着的位置，绿框是会吸到的点
  const at = (q: P) => ({ x: 150 + (q.x - target.x) * 150 / half, y: 150 + (q.y - target.y) * 150 / half }), t = at(s)
  lx.fillStyle = dark ? '#000' : '#fff'; lx.fillRect(0, 0, 300, 300)
  lx.imageSmoothingEnabled = false; lx.drawImage(cv, (target.x - half) * kx, (target.y - half) * ky, half * 2 * kx, half * 2 * ky, 0, 0, 300, 300)
  const line = (w: number, col: string, f: () => void) => { lx.beginPath(); f(); lx.lineWidth = w; lx.strokeStyle = col; lx.stroke() }
  const o = first && job?.type !== 'pin' ? at(v.worldToScreen(M.pin ?? first.p)) : null
  if (snapping) for (const d of around(target, half * 1.4)) { const q = at(v.worldToScreen(d)); line(3, '#30d158', () => lx.arc(q.x, q.y, 7, 0, 7)) }
  if (o) line(3, '#ff9f0a', () => { lx.moveTo(o.x, o.y); lx.lineTo(t.x, t.y) })
  for (const [w, col] of [[5, dark ? '#000' : '#fff'], [2, dark ? '#fff' : '#000']] as const) line(w, col, () => { lx.moveTo(150, 126); lx.lineTo(150, 174); lx.moveTo(126, 150); lx.lineTo(174, 150) })
  if (c.type) { line(5, '#30d158', () => lx.rect(t.x - 14, t.y - 14, 28, 28)); lx.font = '600 28px -apple-system,PingFang SC,sans-serif'; lx.textAlign = 'center'; lx.lineWidth = 7; lx.strokeStyle = dark ? '#000' : '#fff'; lx.strokeText(c.type, 150, 262); lx.fillStyle = '#30d158'; lx.fillText(c.type, 150, 262) }
}

// ---------- 手势 ----------
// 看图：单指移动、双指缩放、双击放大。
// 测量：点一下定点，自动吸到附近的点；按住或滑动出放大镜，对准后松手；移图用双指；选中的尺寸可以拖圆点、拖数字。
// 手写打字：单指干活，双指照样移动缩放。
const stage = $('stage'), fingers = new Map<number, P>()
type Job = { type: 'pan' | 'poke' | 'aim' | 'pin' | 'ink' | 'text' | 'grip' | 'pinch' | 'none'; down: P; w: P; moved: boolean; grip?: M.Grip; before?: string; t: number; to?: P; last?: number }
const HOLD = 220
let holdTimer = 0, job: Job | null = null, tap: { p: P; t: number } | null = null, pinch: { d: number; mid: P } | null = null
const pos = (e: PointerEvent): P => { const r = $('cad').getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
const eat = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation() }
const W = (s: P): P => { const w = cad.curView.screenToWorld(s); return { x: w.x, y: w.y } }
const two = () => { const [a, b] = [...fingers.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } } }
/** 屏幕上 from 处的图纸点挪到 to，同时放大 k 倍 */
function shift(from: P, to: P, k = 1) {
  const c = area(), r = $('cad').getBoundingClientRect(), w0 = W(from), w = c.w / k, h = c.h / k
  if (!(w > 1e-9) || w > 1e12) return
  look({ cx: w0.x - (to.x / r.width - 0.5) * w, cy: w0.y + (to.y / r.height - 0.5) * h, w, h }); remember()
}
function abandon() {
  clearTimeout(holdTimer)
  if (job?.type === 'grip' && job.before) { const i = M.marks.indexOf(job.grip!.m); if (i >= 0) { delete (M.marks[i] as any).dir; Object.assign(M.marks[i], JSON.parse(job.before)); M.redraw() } }
  if (job?.type === 'ink' || job?.type === 'aim' || job?.type === 'pin') { M.setLive(null); showPin(first?.p ?? null) }
  M.setCross(null); M.setDots([]); $('loupe').hidden = true
}
function stopGesture() {
  abandon()
  for (const id of fingers.keys()) if (stage.hasPointerCapture(id)) stage.releasePointerCapture(id)
  fingers.clear(); job = null; pinch = null; tap = null
}
/** 对准用的点：手指移得慢时它走得更慢，方便微调 */
function creep(p: P, was: P, t: number) {
  const j = job!
  if (!snapping) { j.to = p; return }
  const d = Math.hypot(p.x - was.x, p.y - was.y), k = Math.max(0.35, Math.min(1, d / Math.max(1, t - (j.last ?? t - 16)) / 0.35)), r = $('cad').getBoundingClientRect()
  j.to = { x: Math.max(0, Math.min(r.width, j.to!.x + (p.x - was.x) * k)), y: Math.max(0, Math.min(r.height, j.to!.y + (p.y - was.y) * k)) }; j.last = t
}
let trail: { p: P; t: number }[] = []
let aimed: { a: P; b: Hit } | null = null
function aim(p: P) {
  const j = job!, c = pointAt(j.to!, 24, 12)
  if (snapping) M.setDots(around(j.to!))
  if (j.type === 'pin') { aimed = { a: c.p, b: c }; showPin(c.p) }
  else if (j.type === 'grip') {
    const m = j.grip!.m as any, o = j.grip!.key === 'a' ? 'b' : 'a', n = measurePair({ p: m[o], type: '端点' }, c, true)
    m[j.grip!.key] = n.b.p; aimed = null; M.setCross(n.b); loupe(p, j.to!, n.b); M.redraw(); buttons(); return
  } else if (first) { aimed = measurePair(first, c, true); showPin(aimed.a); const d = { k: 'dim' as const, layout: layoutName, a: aimed.a, b: aimed.b.p, at: aimed.b.p }; M.setLive(far(d) ? d : null) }
  else aimed = { a: c.p, b: c }
  M.setCross(aimed.b); loupe(p, j.to!, aimed.b); buttons()
}
const far = (d: { a: P; b: P }) => Math.hypot(d.a.x - d.b.x, d.a.y - d.b.y) > 1.5 * px()
/** 定下一个点。第二点一定，尺寸就量好、摆好、选中，接着点就是量下一个 */
function put(c: Hit, exact: boolean) {
  if (!first) { M.pick(null); setFirst(c); buttons(); return }
  const n = measurePair(first, c, exact), d = { k: 'dim' as const, layout: layoutName, a: n.a, b: n.b.p, at: n.b.p }
  if (!far(d)) { M.setLive(null); showPin(first.p); buttons(); return }
  d.at = M.place(d); setFirst(null); keep('lesson', String(++lesson)); M.pick(d); M.add(d); buttons()
}
stage.addEventListener('pointerdown', e => {
  eat(e); if (!opened || !$('busy').hidden) return
  const p = pos(e); fingers.set(e.pointerId, p); try { stage.setPointerCapture(e.pointerId) } catch {}
  if (fingers.size === 2) { abandon(); job = { type: 'pinch', down: p, w: p, moved: true, t: 0 }; pinch = two(); buttons(); return }
  if (fingers.size > 2) return
  const w = W(p), base = { down: p, w, moved: false, t: e.timeStamp }
  if (tool === 'ink') { job = { ...base, type: 'ink' }; M.setLive({ k: 'ink', layout: layoutName, pts: [w], c: tint }) }
  else if (tool === 'text') job = { ...base, type: 'text' }
  else {
    const g = M.picked ? M.hit(p) : null, q = first && cad.curView.worldToScreen(first.p)
    if (g && g.m === M.picked) job = { ...base, type: 'grip', grip: g, before: JSON.stringify(g.m) }
    else if (q && Math.hypot(q.x - p.x, q.y - p.y) < 14) job = { ...base, type: 'pin', to: { x: q.x, y: q.y } }
    else job = { ...base, type: tool === 'dim' ? 'poke' : 'pan' }
    if (job.type === 'grip' && (g!.key === 'a' || g!.key === 'b')) { const o = cad.curView.worldToScreen((g!.m as any)[g!.key]); job.to = { x: o.x, y: o.y } }
    clearTimeout(holdTimer); miss = false
    // 手指一放下就标出附近能吸的点，和会吸住的那一个
    if (job.type === 'poke' && snapping) { const c = snapAt(p); M.setDots(around(p)); if (c.type) M.setCross(c) }
    if (job.type === 'poke') holdTimer = window.setTimeout(() => {
      if (job?.type !== 'poke' || job.moved) return
      job.type = 'aim'; job.to = snapping ? job.down : fingers.values().next().value!; trail = []
      aim(fingers.values().next().value!)
    }, HOLD)
  }
}, true)
stage.addEventListener('pointermove', e => {
  eat(e); if (!fingers.has(e.pointerId) || !job) return
  const p = pos(e), was = fingers.get(e.pointerId)!; fingers.set(e.pointerId, p)
  if (job.type === 'pinch') { if (fingers.size < 2) return; const n = two(); shift(pinch!.mid, n.mid, pinch!.d > 8 ? n.d / pinch!.d : 1); pinch = n; return }
  if (job.type === 'aim') { job.moved = true; job.to = p; trail.push({ p, t: e.timeStamp }); if (trail.length > 40) trail.shift(); aim(p); return }
  const slop = job.type === 'poke' && e.pointerType === 'touch' ? 11 : 7
  if (!job.moved && Math.hypot(p.x - job.down.x, p.y - job.down.y) < slop) return
  // 测量时滑动手指是找点，点到哪吸到哪；移图用双指
  if (job.type === 'poke') { clearTimeout(holdTimer); job.type = 'aim'; job.moved = true; job.to = p; trail = [{ p, t: e.timeStamp }]; aim(p); return }
  if (!job.moved && job.type === 'pan') { clearTimeout(holdTimer); job.type = 'pan'; job.moved = true; shift(job.down, p); return }
  const start = !job.moved; job.moved = true
  if (job.type === 'pan') shift(was, p)
  else if (job.type === 'pin') { creep(p, start ? job.down : was, e.timeStamp); aim(p) }
  else if (job.type === 'ink') { const l = M.live as any; for (const c of (e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e])) l.pts.push(W(pos(c as PointerEvent))); M.setLive(l) }
  else if (job.type === 'grip') {
    const g = job.grip!, m = g.m as any, w = W(p)
    if (g.key === 'a' || g.key === 'b') { creep(p, start ? job.down : was, e.timeStamp); aim(p); return }
    if (g.key === 'all') { const o = JSON.parse(job.before!); m.pts = o.pts.map((q: P) => ({ x: q.x + w.x - job!.w.x, y: q.y + w.y - job!.w.y })) }
    else { const o = JSON.parse(job.before!)[g.key]; m[g.key] = { x: o.x + w.x - job.w.x, y: o.y + w.y - job.w.y } }
    M.redraw()
  }
}, true)
stage.addEventListener('pointerup', async e => {
  eat(e); if (!fingers.delete(e.pointerId) || !job) return
  const p = pos(e), j = job
  // 双指抬起一根：剩下那根不接着干活，免得误画
  if (j.type === 'pinch' || j.type === 'none') { job = fingers.size ? { ...j, type: 'none' } : null; return }
  job = null; clearTimeout(holdTimer); M.setDots([]); M.setCross(null)
  if (j.type === 'aim' || (j.type === 'pin' && j.moved)) {
    // 手指抬起时常会蹭一下：用抬手前一瞬间对准的位置
    if (snapping && j.type === 'aim') { const q = trail.filter(o => e.timeStamp - o.t > 60).pop(); if (q && Math.hypot(q.p.x - j.to!.x, q.p.y - j.to!.y) < 10) j.to = q.p }
    const c = pointAt(snapping ? j.to! : p, 24, 12); $('loupe').hidden = true
    if (j.type === 'pin') { setFirst(c); buttons() } else put(c, true)
  } else if (tool === 'dim' && !j.moved && (j.type === 'poke' || j.type === 'pin' || j.type === 'grip')) {
    // 点到别的数字是选中它；点在选中尺寸的端点上，是从这里接着量
    const target = j.down, n = first ? null : M.onNumber(target)?.m
    const g = j.grip, q = g && (g.key === 'a' || g.key === 'b') ? cad.curView.worldToScreen((g.m as any)[g.key]) : null
    if (n && (!g || g.key === 'at')) M.pick(n)
    else if (!snapping) put(pointAt(p), false)
    else if (!g || (q && Math.hypot(q.x - target.x, q.y - target.y) < 16)) {
      const c = snapAt(target)
      // 量完点一下空白处，只是取消选中
      if (!c.type) { if (M.picked && !first) M.pick(null); else miss = true } else put(c, false)
    }
    buttons()
  }
  else if (j.type === 'ink') { const l = M.live as any; M.setLive(null); if (l?.pts.length > 1) M.add(l) }
  else if (j.type === 'text') { const s = await askText(); if (s) { M.add({ k: 'text', layout: layoutName, p: j.w, s, c: tint }); setTool('view') } }
  else if (j.type === 'grip') {
    M.setCross(null); $('loupe').hidden = true
    if (j.moved) {
      const { m, key } = j.grip!
      if (!snapping && m.k === 'dim' && (key === 'a' || key === 'b')) m[key] = W(p)
      const now = JSON.stringify(m); Object.assign(m, JSON.parse(j.before!)); M.snap(); Object.assign(m, JSON.parse(now)); M.done()
    }
    else if (j.grip!.m.k === 'text') { const m = j.grip!.m, s = await askText(m.s); if (s) { M.snap(); m.s = s; M.done() } }
  } else if (!j.moved) {
    if (tap && e.timeStamp - tap.t < 320 && Math.hypot(tap.p.x - p.x, tap.p.y - p.y) < 30) { tap = null; const r = $('cad').getBoundingClientRect(); shift(p, { x: r.width / 2, y: r.height / 2 }, 2.5); return }
    tap = { p, t: e.timeStamp }; if (tool === 'view') M.pick(M.hit(p)?.m ?? null); buttons()
  }
}, true)
stage.addEventListener('pointercancel', e => { eat(e); fingers.delete(e.pointerId); abandon(); buttons(); job = fingers.size && job ? { ...job, type: 'none' } : null }, true)
stage.addEventListener('wheel', e => { eat(e); if (opened) { const p = pos(e as any); shift(p, p, Math.exp(-e.deltaY * 0.0015)) } }, { capture: true, passive: false })
for (const t of ['touchstart', 'touchmove', 'touchend', 'mousedown', 'mousemove', 'mouseup', 'click', 'dblclick', 'contextmenu']) stage.addEventListener(t, eat, { capture: true, passive: false })
document.addEventListener('gesturestart', e => e.preventDefault())
function askText(v = '') {
  const d = $<HTMLDialogElement>('ask'), a = d.querySelector('textarea')!; a.value = v; d.returnValue = ''; d.showModal(); a.focus()
  return new Promise<string>(k => d.addEventListener('close', () => k(d.returnValue === 'ok' ? a.value.trim() : ''), { once: true }))
}

// 引擎重算视口的宽高时保留相机中心。图纸区也可能因底栏出现而改变大小。
let resizeFrame = 0
new ResizeObserver(() => {
  const active = job
  cancelAnimationFrame(resizeFrame)
  resizeFrame = requestAnimationFrame(() => {
    const host = $('cad'), v = cad.curView as any
    const w = host.clientWidth, h = host.clientHeight
    if (!w || !h) return
    if (active && job === active) { stopGesture(); buttons() }
    if (v.width !== w || v.height !== h) v.onWindowResize()
    if (opened && first && w > 48 && h > 48) {
      const p = v.worldToScreen(first.p)
      const ratio = Math.max(1, Math.abs(p.x - w / 2) / (w / 2 - 20), Math.abs(p.y - h / 2) / (h / 2 - 20))
      if (ratio > 1) { const c = area(); look({ ...c, w: c.w * ratio, h: c.h * ratio }) }
    }
    M.redraw()
  })
}).observe($('cad'))

// ---------- 启动 ----------
buttons(); recents()
const direct = inc.fromHash()
const arrive = (g: inc.Got | null | undefined) => { if (g) open(g.name, g.buf); else if (g === null) say('图纸没有完整传过来。\n点「粘贴打开微信图纸」就能打开。') }
addEventListener('hashchange', () => arrive(inc.fromHash()))
const next = sessionStorage.getItem('next'), broke = pref('opening', '')
sessionStorage.removeItem('next'); localStorage.removeItem('dwg.opening')
if (direct !== undefined) arrive(direct)
else if (next) {
  $('busy').hidden = false
  Promise.all([store.get(next), store.data(next)]).then(([r, buf]) => { if (r && buf) return open(r.name, buf, r); $('busy').hidden = true })
} else if (broke) say(`上次打开「${broke}」时手机内存不够，页面被系统关掉了。\n关掉其他 App 再试一次。`)
// ---------- 自动更新：回到前台就查，下好后等停在首页时换上，不打断正在看的图 ----------
$('ver').textContent = '版本 ' + __BUILD__
const sw = navigator.serviceWorker, idle = () => !$('welcome').hidden && $('busy').hidden && !($('msg') as HTMLDialogElement).open
let reg: ServiceWorkerRegistration | undefined, swap = false, checked = 0
const had = !!sw?.controller
function settle() { if (reg?.waiting && idle()) { swap = true; $('ready').textContent = '正在换上新版…'; reg.waiting.postMessage('go') } }
function watch(w: ServiceWorker | null) {
  if (!w) return
  if (had) $('ready').textContent = '正在下载新版…'
  w.addEventListener('statechange', () => { if (w.state === 'installed') had ? settle() : 0; if (w.state === 'redundant' && had && !swap) $('ready').textContent = '新版没下完，下次打开再试。' })
}
async function check(byHand = false) {
  if (!reg || (!byHand && Date.now() - checked < 20000)) return
  checked = Date.now(); if (byHand) $('ready').textContent = '正在检查…'
  try { await reg.update() } catch { if (byHand) $('ready').textContent = '现在连不上网，下次再查。'; return }
  if (reg.waiting) settle(); else if (byHand && !reg.installing) $('ready').textContent = '已经是最新版。'
}
if (sw) {
  sw.addEventListener('controllerchange', () => { if (swap) location.reload() })
  sw.register('./sw.js').then(r => { reg = r; checked = Date.now(); watch(r.installing); r.addEventListener('updatefound', () => watch(r.installing)); settle(); return sw.ready })
    .then(() => { if (!reg!.installing && !swap) $('ready').textContent = '已存到手机，没网也能用。图纸只留在这台手机里。' }).catch(() => {})
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check() })
  addEventListener('pageshow', e => { if (e.persisted) check() })
  $('ver').onclick = () => check(true)
}
navigator.storage?.persist?.()
Object.assign(window as any, { lab: { cad, open, goLayout, layouts, setTool, fit, area, look, snapAt, around, pair, M, first: () => first, job: () => job, inc, missed: () => cad.curView.missedData }, labReady: true })
