import { formatMeasurementLength } from '@mlightcad/cad-simple-viewer'
import { paperNote } from './paper'
/** 尺寸、手写、文字：位置跟着图纸走，线宽和字号按屏幕算。只存在手机里，不改原图 */
export type P = { x: number; y: number }
export type Mark = { layout: string } & ({ k: 'dim'; a: P; b: P; at: P } | { k: 'ink'; pts: P[] } | { k: 'text'; p: P; s: string })
export type Grip = { m: Mark; key: 'a' | 'b' | 'at' | 'p' | 'all' }
const NS = 'http://www.w3.org/2000/svg'
const el = (n: string, at: Record<string, string | number>) => { const e = document.createElementNS(NS, n); for (const k in at) e.setAttribute(k, String(at[k])); return e }
export let marks: Mark[] = []
export let picked: Mark | null = null
export let live: Mark | null = null
export let cross: { p: P; type: string } | null = null
let undoStack: string[] = [], cad: any, svg: SVGSVGElement, layout = () => '', light = () => false, changed = () => {}, last = '', dirty = true
export const setLive = (m: Mark | null) => { live = m; dirty = true }
export const setCross = (c: typeof cross) => { cross = c; dirty = true }
export const pick = (m: Mark | null) => { picked = m; dirty = true }
export const redraw = () => { dirty = true }
export const load = (m: Mark[]) => { marks = m; undoStack = []; picked = live = null; dirty = true }
export const snap = () => { undoStack.push(JSON.stringify(marks)); if (undoStack.length > 60) undoStack.shift() }
export const done = () => { dirty = true; changed() }
export const add = (m: Mark) => { snap(); marks.push(m); done() }
export const remove = (m: Mark) => { snap(); marks.splice(marks.indexOf(m), 1); picked = null; done() }
export function undo() { const s = undoStack.pop(); if (s === undefined) return false; marks = JSON.parse(s); picked = null; done(); return true }
const real = (p: P[]) => (globalThis as any).kantuReal?.(p) ?? p
export const label = (d: { a: P; b: P }) => {
  const [a, b] = real([d.a, d.b]), n = paperNote([d.a, d.b]), t = formatMeasurementLength(cad.curDocument.database, Math.hypot(a.x - b.x, a.y - b.y))
  return n === 'paper' ? `纸面 ${t}（非实物）` : n === 'cross' ? t + '（跨两个视图）' : t
}
const S = (p: P): P => cad.curView.worldToScreen(p)
function geo(d: Extract<Mark, { k: 'dim' }>) {
  const a = S(d.a), b = S(d.b), c = S(d.at), len = Math.hypot(b.x - a.x, b.y - a.y); if (len < 1) return null
  const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, nx = -uy, ny = ux, off = (c.x - a.x) * nx + (c.y - a.y) * ny
  const p = { x: a.x + nx * off, y: a.y + ny * off }, q = { x: b.x + nx * off, y: b.y + ny * off }
  let r = Math.atan2(uy, ux) * 180 / Math.PI; if (r > 90.5) r -= 180; else if (r <= -89.5) r += 180
  const R = r * Math.PI / 180, mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
  return { a, b, p, q, ux, uy, nx, ny, off, s: Math.sign(off) || 1, r, mid, txt: { x: mid.x + Math.sin(R) * 14, y: mid.y - Math.cos(R) * 14 } }
}
function draw(m: Mark) {
  const on = m === picked, c = on ? '#2997ff' : light() ? '#c04a00' : '#ff9f0a', halo = light() ? '#fff' : '#000', g = el('g', {})
  const txt = (s: string, x: number, y: number, size: number, more = {}) => { const t = el('text', { x, y, fill: c, stroke: halo, 'stroke-width': 4, 'paint-order': 'stroke', 'font-size': size, 'font-weight': 600, 'font-family': '-apple-system,PingFang SC,sans-serif', ...more }); t.textContent = s; g.append(t) }
  if (m.k === 'dim') {
    const k = geo(m); if (!k) return null
    const { a, b, p, q, ux, uy, nx, ny, off, s, r, mid } = k
    let path = `M${p.x} ${p.y}L${q.x} ${q.y}`
    if (Math.abs(off) > 6) for (const [i, o] of [[a, p], [b, q]]) path += `M${i.x + nx * s * 4} ${i.y + ny * s * 4}L${o.x + nx * s * 6} ${o.y + ny * s * 6}`
    const tx = (ux + nx) * 5, ty = (uy + ny) * 5
    for (const o of [p, q]) path += `M${o.x - tx} ${o.y - ty}L${o.x + tx} ${o.y + ty}`
    g.append(el('path', { d: path, stroke: c, 'stroke-width': on ? 2.5 : 1.6, fill: 'none' }))
    txt(label(m), mid.x, mid.y - 7, 18, { 'text-anchor': 'middle', transform: `rotate(${r} ${mid.x} ${mid.y})` })
    if (on) for (const o of [a, b]) g.append(el('circle', { cx: o.x, cy: o.y, r: 8, fill: '#fff', stroke: c, 'stroke-width': 3 }))
  } else if (m.k === 'ink') {
    const s = m.pts.map(S); g.append(el('path', { d: 'M' + s.map(p => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L'), stroke: c, 'stroke-width': on ? 4.5 : 3, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }))
  } else m.s.split('\n').forEach((l, i) => { const p = S(m.p); txt(l, p.x, p.y + i * 25, 20) })
  return g
}
export const here = () => marks.filter(m => m.layout === layout())
function render() {
  const v = cad.curView, o = v.worldToScreen({ x: 0, y: 0 }), e = v.worldToScreen({ x: 1000, y: 1000 }), sig = [o.x, o.y, e.x, e.y].join()
  if (!dirty && sig === last) return
  last = sig; dirty = false
  const kids = [...here(), ...(live ? [live] : [])].map(draw).filter(g => !!g) as Element[]
  if (cross) { const p = S(cross.p); kids.push(el('path', { d: `M${p.x - 14} ${p.y}H${p.x + 14}M${p.x} ${p.y - 14}V${p.y + 14}`, stroke: cross.type ? '#30d158' : '#fff', 'stroke-width': 1.5 })); if (cross.type) kids.push(el('rect', { x: p.x - 7, y: p.y - 7, width: 14, height: 14, stroke: '#30d158', 'stroke-width': 2.5, fill: 'none' })) }
  svg.replaceChildren(...kids)
}
const seg = (m: P, a: P, b: P) => { const x = b.x - a.x, y = b.y - a.y, t = Math.max(0, Math.min(1, ((m.x - a.x) * x + (m.y - a.y) * y) / (x * x + y * y || 1))); return Math.hypot(m.x - a.x - x * t, m.y - a.y - y * t) }
/** 手指点中了哪条标记；手指粗，容差放大 */
export function hit(m: P): Grip | null {
  if (picked?.k === 'dim') { const k = geo(picked); if (k) { const da = Math.hypot(m.x - k.a.x, m.y - k.a.y), dbb = Math.hypot(m.x - k.b.x, m.y - k.b.y); if (Math.min(da, dbb) < 26) return { m: picked, key: da < dbb ? 'a' : 'b' } } }
  for (const x of here().reverse()) {
    if (x.k === 'dim') { const k = geo(x); if (k && (seg(m, k.p, k.q) < 16 || Math.hypot(m.x - k.txt.x, m.y - k.txt.y) < 26)) return { m: x, key: 'at' } }
    else if (x.k === 'ink') { const s = x.pts.map(S); if (s.some((p, i) => i && seg(m, s[i - 1], p) < 16)) return { m: x, key: 'all' } }
    else { const p = S(x.p), l = x.s.split('\n'); if (m.x > p.x - 10 && m.x < p.x + Math.max(...l.map(t => [...t].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 20 : 11), 0))) + 10 && m.y > p.y - 28 && m.y < p.y + (l.length - 1) * 25 + 12) return { m: x, key: 'p' } }
  }
  return null
}
export function start(app: any, host: SVGSVGElement, o: { layout: () => string; light: () => boolean; changed: () => void }) {
  cad = app; svg = host; layout = o.layout; light = o.light; changed = o.changed
  const loop = () => { try { render() } catch (e) { console.warn(e) } requestAnimationFrame(loop) }; loop()
}
