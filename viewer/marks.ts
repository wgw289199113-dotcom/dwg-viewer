import { formatMeasurementLength } from '@mlightcad/cad-simple-viewer'
import { paperNote } from './paper'
/** 尺寸、手写、文字：位置跟着图纸走，线宽和字号按屏幕算。只存在手机里，不改原图 */
export type P = { x: number; y: number }
/** 手写和打字的颜色；没记颜色的旧标记算红色 */
export type Tint = 'red' | 'blue'
export type Mark = { layout: string } & ({ k: 'dim'; a: P; b: P; at: P; dir?: 'h' | 'v' } | { k: 'ink'; pts: P[]; c?: Tint } | { k: 'text'; p: P; s: string; c?: Tint })
export type Grip = { m: Mark; key: 'a' | 'b' | 'at' | 'p' | 'all' }
const NS = 'http://www.w3.org/2000/svg'
const el = (n: string, at: Record<string, string | number>) => { const e = document.createElementNS(NS, n); for (const k in at) e.setAttribute(k, String(at[k])); return e }
export let marks: Mark[] = []
export let picked: Mark | null = null
export let live: Mark | null = null
export let cross: { p: P; type: string } | null = null
let undoStack: string[] = [], cad: any, svg: SVGSVGElement, layout = () => '', light = () => false, changed = () => {}, last = '', dirty = true
export const setLive = (m: Mark | null) => { live = m; dirty = true }
/** 已经定好的第一点 */
export let pin: P | null = null
let pinSnapping = true
export const setPin = (p: P | null, snapping = true) => { pin = p; pinSnapping = snapping; dirty = true }
export const setCross = (c: typeof cross) => { cross = c; dirty = true }
/** 手指附近能吸住的点 */
let dots: P[] = []
export const setDots = (d: P[]) => { dots = d; dirty = true }
export const pick = (m: Mark | null) => { picked = m; dirty = true }
export const redraw = () => { dirty = true }
export const load = (m: Mark[]) => { marks = m; undoStack = []; picked = live = pin = null; dirty = true }
export const snap = () => { undoStack.push(JSON.stringify(marks)); if (undoStack.length > 60) undoStack.shift() }
export const done = () => { dirty = true; changed() }
export const add = (m: Mark) => { snap(); marks.push(m); done() }
export const remove = (m: Mark) => { snap(); marks.splice(marks.indexOf(m), 1); picked = null; done() }
export function undo() { const s = undoStack.pop(); if (s === undefined) return false; marks = JSON.parse(s); picked = null; done(); return true }
/** 只量横向或竖向时，占斜线长度的几分之几 */
const part = (d: { a: P; b: P; dir?: 'h' | 'v' }) => d.dir ? Math.abs(d.dir === 'h' ? d.b.x - d.a.x : d.b.y - d.a.y) / (Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) || 1) : 1
const real = (p: P[]) => (globalThis as any).kantuReal?.(p) ?? p
export const label = (d: { a: P; b: P; dir?: 'h' | 'v' }) => {
  const [a, b] = real([d.a, d.b]), n = paperNote([d.a, d.b])
  const length = Math.hypot(a.x - b.x, a.y - b.y) * part(d)
  // 坐标换算可能让刚好在进位线上的值少一个浮点位，例如 31/32 英寸。
  const t = formatMeasurementLength(cad.curDocument.database, length + Math.min(length * Number.EPSILON * 2, 1e-9))
  return n === 'paper' ? `纸面 ${t}（非实物）` : n === 'cross' ? t + '（跨两个视图）' : t
}
const S = (p: P): P => cad.curView.worldToScreen(p)
const distance = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y)
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
function geo(d: Extract<Mark, { k: 'dim' }>) {
  const a = S(d.a), b = S(d.b), c = S(d.at), vx = d.dir === 'v' ? 0 : b.x - a.x, vy = d.dir === 'h' ? 0 : b.y - a.y, len = Math.hypot(vx, vy); if (len < 1) return null
  const ux = vx / len, uy = vy / len, nx = -uy, ny = ux, side = (o: P) => (c.x - o.x) * nx + (c.y - o.y) * ny, oa = side(a), ob = side(b)
  const p = { x: a.x + nx * oa, y: a.y + ny * oa }, q = { x: b.x + nx * ob, y: b.y + ny * ob }
  let r = Math.atan2(uy, ux) * 180 / Math.PI; if (r > 90.5) r -= 180; else if (r <= -89.5) r += 180
  const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
  return { a, b, p, q, ux, uy, nx, ny, oa, ob, r, mid }
}
type DimGeometry = NonNullable<ReturnType<typeof geo>>
function numberBox(k: DimGeometry, word: string, pickedMark: boolean) {
  const width = [...word].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 19 : 11), 14)
  const theta = k.r * Math.PI / 180, cos = Math.cos(theta), sin = Math.sin(theta)
  const halfW = Math.abs(cos) * width / 2 + Math.abs(sin) * 16 + 3
  const halfH = Math.abs(sin) * width / 2 + Math.abs(cos) * 16 + 3
  const inView = [k.a, k.b, k.p, k.q, k.mid].some(p => p.x >= 0 && p.y >= 0 && p.x <= svg.clientWidth && p.y <= svg.clientHeight)
  const center = (side: number) => {
    const x = k.mid.x + sin * side, y = k.mid.y - cos * side
    return inView
      ? { x: clamp(x, halfW, svg.clientWidth - halfW), y: clamp(y, halfH, svg.clientHeight - halfH) }
      : { x, y }
  }
  const local = (p: P, c: P) => ({ x: (p.x-c.x)*cos + (p.y-c.y)*sin, y: (p.y-c.y)*cos - (p.x-c.x)*sin })
  const h = pickedMark ? knobs(k) : null
  const candidates = [center(22), center(-22), center(46), center(-46)]
  const c = (h && candidates.find(candidate => [h.a, h.b].every(p => {
    const q = local(p, candidate)
    return Math.hypot(Math.max(0, Math.abs(q.x) - width / 2), Math.max(0, Math.abs(q.y) - 16)) >= 16
  }))) || candidates[0]
  const contains = (p: P, padding: number) => {
    const q = local(p,c)
    return Math.abs(q.x) <= width / 2 + padding && Math.abs(q.y) <= 16 + padding
  }
  return { c, width, contains }
}
/** 端点的拖柄放在端点外侧，手指按着拖柄也看得见端点 */
function knobs(k: NonNullable<ReturnType<typeof geo>>) {
  const l = Math.hypot(k.b.x - k.a.x, k.b.y - k.a.y) || 1, x = (k.b.x - k.a.x) / l, y = (k.b.y - k.a.y) / l, w = svg.clientWidth, h = svg.clientHeight, s = Math.sign(k.oa) || 1
  const put = (o: P, dir: number, other?: P): P => {
    if (o.x < -22 || o.x > w + 22 || o.y < -22 || o.y > h + 22) return o
    const candidates = [[x * dir, y * dir], [-k.nx * s, -k.ny * s], [k.nx * s, k.ny * s], [-x * dir, -y * dir]]
      .map(([i, j]) => ({ x: clamp(o.x + i * 40, 22, w - 22), y: clamp(o.y + j * 40, 22, h - 22) }))
    return candidates.find(q => distance(q, o) >= 20 && (!other || distance(q, other) >= 38)) ?? candidates[0]
  }
  const a = put(k.a, -1)
  return { a, b: put(k.b, 1, a) }
}
/** 量完自动摆好尺寸线：横的放上面，竖的放左边，离屏幕边太近就换一侧 */
export function place(d: { a: P; b: P; dir?: 'h' | 'v' }): P {
  const a = S(d.a), b = S(d.b), v = d.dir === 'v' ? { x: 0, y: 1 } : d.dir === 'h' ? { x: 1, y: 0 } : { x: b.x - a.x, y: b.y - a.y }, l = Math.hypot(v.x, v.y) || 1
  let nx = v.y / l, ny = -v.x / l; if (ny > 0.05 || (Math.abs(ny) <= 0.05 && nx > 0)) { nx = -nx; ny = -ny }
  const at = (k: number) => ({ x: (a.x + b.x) / 2 + nx * k, y: (a.y + b.y) / 2 + ny * k }), base = Math.max(Math.abs((b.x - a.x) * nx + (b.y - a.y) * ny) / 2, 0) + 44, t = at(base)
  const w = cad.curView.screenToWorld(t.x < 40 || t.y < 40 || t.x > svg.clientWidth - 40 || t.y > svg.clientHeight - 40 ? at(-base) : t); return { x: w.x, y: w.y }
}
function draw(m: Mark) {
  const on = m === picked, c = m.k !== 'dim' ? (m.c === 'blue' ? (light() ? '#0064d2' : '#2997ff') : light() ? '#d70015' : '#ff3b30') : on ? '#2997ff' : light() ? '#c04a00' : '#ff9f0a', halo = light() ? '#fff' : '#000', g = el('g', {})
  const txt = (s: string, x: number, y: number, size: number, more = {}) => { const t = el('text', { x, y, fill: c, stroke: halo, 'stroke-width': 4, 'paint-order': 'stroke', 'font-size': size, 'font-weight': 600, 'font-family': '-apple-system,PingFang SC,sans-serif', ...more }); t.textContent = s; g.append(t) }
  if (m.k === 'dim') {
    const k = geo(m); if (!k) return null
    const { a, b, p, q, ux, uy, nx, ny, r } = k
    let path = `M${p.x} ${p.y}L${q.x} ${q.y}`
    for (const [i, o, off] of [[a, p, k.oa], [b, q, k.ob]] as [P, P, number][]) { const s = Math.sign(off); if (Math.abs(off) > 6) path += `M${i.x + nx * s * 4} ${i.y + ny * s * 4}L${o.x + nx * s * 6} ${o.y + ny * s * 6}` }
    const tx = (ux + nx) * 5, ty = (uy + ny) * 5
    for (const o of [p, q]) path += `M${o.x - tx} ${o.y - ty}L${o.x + tx} ${o.y + ty}`
    g.append(el('path', { d: path, stroke: c, 'stroke-width': on ? 2.5 : 1.6, fill: 'none' }))
    const word = label(m), n = numberBox(k, word, on), turn = { transform: `rotate(${r} ${n.c.x} ${n.c.y})` }
    if (on) g.append(el('rect', { x: n.c.x - n.width / 2, y: n.c.y - 16, width: n.width, height: 32, rx: 8, fill: c, stroke: 'none', ...turn }))
    txt(word, n.c.x, n.c.y + 6, 18, { 'text-anchor': 'middle', ...turn, ...(on ? { fill: '#fff', stroke: 'none' } : {}) })
    if (on) { const h = knobs(k); for (const [o, n] of [[a, h.a], [b, h.b]]) g.append(el('path', { d: `M${o.x} ${o.y}L${n.x} ${n.y}`, stroke: c, 'stroke-width': 2, 'stroke-dasharray': '3 4' }), el('circle', { cx: o.x, cy: o.y, r: 4, fill: '#fff', stroke: c, 'stroke-width': 2 }), el('circle', { cx: n.x, cy: n.y, r: 13, fill: '#fff', stroke: c, 'stroke-width': 4 })) }
  } else if (m.k === 'ink') {
    const s = m.pts.map(S), d = 'M' + s.map(p => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L')
    // 选中时颜色不变，外面加一圈，不然蓝色的看不出选没选中
    if (on) g.append(el('path', { d, stroke: light() ? '#8e8e93' : '#fff', 'stroke-width': 9, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: .55 }))
    g.append(el('path', { d, stroke: c, 'stroke-width': on ? 4 : 3, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }))
  } else m.s.split('\n').forEach((l, i) => { const p = S(m.p); txt(l, p.x, p.y + i * 25, 20, on ? { stroke: light() ? '#c7c7cc' : '#fff' } : {}) })
  return g
}
export const here = () => marks.filter(m => m.layout === layout())
function render() {
  const v = cad.curView, o = v.worldToScreen({ x: 0, y: 0 }), e = v.worldToScreen({ x: 1000, y: 1000 }), sig = [o.x, o.y, e.x, e.y].join()
  if (!dirty && sig === last) return
  last = sig; dirty = false
  const kids = [...here(), ...(live ? [live] : [])].map(draw).filter(g => !!g) as Element[]
  for (const d of dots) { const p = S(d); kids.push(el('circle', { cx: p.x, cy: p.y, r: 4, stroke: '#30d158', 'stroke-width': 1.8, fill: light() ? '#fff' : '#000' })) }
  if (pin) { const p = S(pin), c = pinSnapping ? '#30d158' : light() ? '#000' : '#fff'; kids.push(el('circle', { cx: p.x, cy: p.y, r: 11, stroke: c, 'stroke-width': 2.5, fill: 'none' }), el('circle', { cx: p.x, cy: p.y, r: 3, fill: c, stroke: 'none' })) }
  if (cross) { const p = S(cross.p); kids.push(el('path', { d: `M${p.x - 14} ${p.y}H${p.x + 14}M${p.x} ${p.y - 14}V${p.y + 14}`, stroke: cross.type ? '#30d158' : !pinSnapping && light() ? '#000' : '#fff', 'stroke-width': 1.5 })); if (cross.type) kids.push(el('rect', { x: p.x - 7, y: p.y - 7, width: 14, height: 14, stroke: '#30d158', 'stroke-width': 2.5, fill: 'none' })) }
  svg.replaceChildren(...kids)
}
const seg = (m: P, a: P, b: P) => { const x = b.x - a.x, y = b.y - a.y, t = Math.max(0, Math.min(1, ((m.x - a.x) * x + (m.y - a.y) * y) / (x * x + y * y || 1))); return Math.hypot(m.x - a.x - x * t, m.y - a.y - y * t) }
/** 手指点中了哪条标记；手指粗，容差放大 */
export function hit(m: P): Grip | null {
  if (picked?.k === 'dim' && picked.layout === layout()) {
    const k = geo(picked)
    if (k) {
      const h = knobs(k), da = distance(m, h.a), db = distance(m, h.b)
      if (Math.min(da, db) <= 14) return { m: picked, key: da <= db ? 'a' : 'b' }
      if (numberBox(k, label(picked), true).contains(m, 6)) return { m: picked, key: 'at' }
      if (Math.min(da, db) <= 22) return { m: picked, key: da <= db ? 'a' : 'b' }
      const a = distance(m, k.a), b = distance(m, k.b)
      if (Math.min(a, b) <= 13) return { m: picked, key: a <= b ? 'a' : 'b' }
      if (seg(m, k.p, k.q) < 16) return { m: picked, key: 'at' }
    }
  }
  for (const x of here().reverse()) {
    if (x.k === 'dim') { const k = geo(x); if (k && (seg(m, k.p, k.q) < 16 || numberBox(k, label(x), x === picked).contains(m, 6))) return { m: x, key: 'at' } }
    else if (x.k === 'ink') { const s = x.pts.map(S); if (s.some((p, i) => i && seg(m, s[i - 1], p) < 16)) return { m: x, key: 'all' } }
    else { const p = S(x.p), l = x.s.split('\n'); if (m.x > p.x - 10 && m.x < p.x + Math.max(...l.map(t => [...t].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 20 : 11), 0))) + 10 && m.y > p.y - 28 && m.y < p.y + (l.length - 1) * 25 + 12) return { m: x, key: 'p' } }
  }
  return null
}
/** 测量时点到已有尺寸的数字：选中它，不当成新的点 */
export function onNumber(m: P) {
  for (const x of here().reverse()) {
    if (x.k !== 'dim') continue
    const k = geo(x)
    if (k && numberBox(k, label(x), x === picked).contains(m, 6)) return { m: x }
  }
}
export function start(app: any, host: SVGSVGElement, o: { layout: () => string; light: () => boolean; changed: () => void }) {
  cad = app; svg = host; layout = o.layout; light = o.light; changed = o.changed
  const loop = () => { try { render() } catch (e) { console.warn(e) } requestAnimationFrame(loop) }; loop()
}
