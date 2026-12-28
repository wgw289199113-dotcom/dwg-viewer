/**
 * 手指定点：点在哪、吸到什么。和电脑版用同一份候选点，挑选规则按手指重写：
 * 端点、交点优先，但手指正下方的线赢过远处的端点；落在线上时记住这条线，两点之间就能量垂直距离。
 */
import { AcEdOsnapResolver } from '@mlightcad/cad-simple-viewer'
import type { P } from './marks'
export type Line = { p: P; d: P }
export type Hit = { p: P; type: string; line?: Line }
const MODE: Record<number, string> = { 1: '端点', 2: '中点', 3: '圆心', 4: '节点', 5: '象限点', 6: '交点', 7: '插入点', 8: '垂足', 9: '切点', 10: '线上', 11: '中心' }
// 换算成像素的让步：越小越容易吸上
const COST: Record<number, number> = { 1: 0, 6: 0, 3: 2, 5: 5, 2: 6, 10: 11 }
const len = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y)
let resolver: any = null, seen: any = null
let rounds: number[] = [], turn = 0
/** 打开图后趁空闲把所有圆和圆弧的圆心记下来（x、y、半径），图块里的也算 */
export async function indexCentres(db: any) {
  const me = ++turn, out: number[] = []; rounds = []
  let t = performance.now(), seenAny = 0
  const layers = db.tables.layerTable, off = new Map<string, boolean>()
  const hidden = (l: string) => { let v = off.get(l); if (v === undefined) { const r = layers.getAt(l); off.set(l, v = !!r && (r.isOff || r.isFrozen)) } return v }
  async function walk(rec: any, m: any, deep: number): Promise<void> {
    if (!rec || deep > 6) return
    for (const e of rec.newIterator()) {
      if (++seenAny > 600000 || out.length > 300000 || me !== turn) return
      if (seenAny % 64 === 0 && performance.now() - t > 8) { await new Promise(r => setTimeout(r, 12)); t = performance.now() }
      try {
        if (e.visibility === false || (e.layer !== '0' && hidden(e.layer))) continue
        if (e.blockTransform && e.blockTableRecord) { await walk(e.blockTableRecord, m ? m.clone().multiply(e.blockTransform) : e.blockTransform.clone(), deep + 1); continue }
        if (!(e.radius > 0) || !e.center) continue
        const g = m?.elements, c = e.center, x = g ? g[0] * c.x + g[4] * c.y + g[12] : c.x, y = g ? g[1] * c.x + g[5] * c.y + g[13] : c.y, R = e.radius * (g ? Math.hypot(g[0], g[1]) : 1)
        if (Number.isFinite(x + y + R)) out.push(x, y, R)
      } catch { /* 个别对象读不出就跳过 */ }
    }
  }
  await walk(db.tables.blockTable.modelSpace, null, 0)
  if (me === turn) rounds = out
}
export function setup(view: () => any) {
  const px = () => { const v = view(), a = v.screenToWorld({ x: 0, y: 0 }), b = v.screenToWorld({ x: 100, y: 0 }); return Math.abs(b.x - a.x) / 100 }
  const near = (w: P, r: number): any[] => {
    const v = view(); if (seen !== v) { resolver = new AcEdOsnapResolver(v); seen = v }
    try { return resolver.collectOsnapPoints(w, w, r, r * px()) } catch (e) { console.warn('吸附', e); return [] }
  }
  /** 过 q 的直线方向；是弧线就没有 */
  function lineAt(q: P): Line | undefined {
    const u = px(), on = (w: P, r: number) => near(w, 3).filter(c => c.type === 10 && len(c, w) < r * u)
    let best: P | null = null
    for (const w of [{ x: q.x + u, y: q.y }, { x: q.x, y: q.y + u }, { x: q.x - u, y: q.y }, { x: q.x, y: q.y - u }]) for (const c of on(w, 1.01)) if (len(c, q) < 1.01 * u && len(c, q) > 0.3 * u && (!best || len(c, q) > len(best, q))) best = { x: c.x, y: c.y }
    if (!best) return
    const l = len(best, q), d = { x: (best.x - q.x) / l, y: (best.y - q.y) / l }
    for (const k of [6, -6]) if (on({ x: q.x + d.x * k * u, y: q.y + d.y * k * u }, 0.02).length) return { p: q, d }
  }
  /** 圆心：引擎要手指碰到圆弧才给，这里直接按位置找 */
  function centres(w: P, r: number): any[] {
    if (!rounds.length) return []
    const v = view(), u = px(), out: any[] = [], lv = v.activeLayoutView
    const scan = (m: P, k: number, back: (p: P) => P) => {
      const reach = r * u * k, one = u * k
      for (let i = 0; i < rounds.length; i += 3) {
        const dx = rounds[i] - m.x, dy = rounds[i + 1] - m.y, R = rounds[i + 2]
        if (dx < reach && dx > -reach && dy < reach && dy > -reach && R > 5 * one && R < 300 * one) { out.push({ ...back({ x: rounds[i], y: rounds[i + 1] }), type: 3 }); if (out.length > 60) return }
      }
    }
    if (v.activeLayoutBtrId === v._scene.modelSpaceBtrId) scan(w, 1, p => p)
    else for (const q of lv?.viewportViews ?? []) {
      if (!q.containsPaperPoint(w)) continue
      const o = q.paperPointToModel({ x: 0, y: 0 }), x = q.paperPointToModel({ x: 1, y: 0 }), y = q.paperPointToModel({ x: 0, y: 1 }), A = x.x - o.x, B = y.x - o.x, C = x.y - o.y, D = y.y - o.y, t = A * D - B * C
      if (t) scan(q.paperPointToModel(w), Math.hypot(A, C), p => { const i = p.x - o.x, j = p.y - o.y; return { x: (D * i - B * j) / t, y: (A * j - C * i) / t } })
    }
    return out
  }
  const all = (s: P, r: number) => { const w = view().screenToWorld(s), u = px(); return { w, u, c: [...near(w, r), ...centres(w, r)].filter(c => c.type in COST && len(c, w) < r * u) } }
  /** r：多远能吸住（像素）。give：线要比点近这么多才算点在线上 */
  function snapAt(s: P, r = 32, give = 16): Hit {
    const { w, u, c: list } = all(s, r)
    let best: any = null, score = Infinity
    for (const c of list) { const k = len(c, w) / u + (c.type === 10 ? give : COST[c.type]); if (k < score - 1e-6) { score = k; best = c } }
    if (!best) return { p: { x: w.x, y: w.y }, type: '' }
    const p = { x: best.x, y: best.y }
    return { p, type: MODE[best.type], line: best.type === 10 || best.type === 2 ? lineAt(p) : undefined }
  }
  /** 手指附近能吸住的点，画出来给人看 */
  function around(s: P, r = 60): P[] {
    const { w, u, c } = all(s, r), out: P[] = []
    for (const q of c.filter(q => q.type !== 10).sort((a, b) => len(a, w) - len(b, w))) { if (out.length > 30) break; if (!out.some(o => len(o, q) < 7 * u)) out.push({ x: q.x, y: q.y }) }
    return out
  }
  const foot = (a: P, l: Line): P => { const t = (a.x - l.p.x) * l.d.x + (a.y - l.p.y) * l.d.y; return { x: l.p.x + l.d.x * t, y: l.p.y + l.d.y * t } }
  /** 可以沿线滑到垂直位置：量得出长度，而且没有离手指点的地方太远 */
  const slides = (from: P, to: P, other: P) => len(to, other) > 6 * px() && len(from, to) < 0.85 * len(from, other)
  /** 定第二点。任何一头落在线上（不是端点、交点）时，自动量垂直距离，不会因为点高点低就量斜了 */
  function pair(a: Hit, b: Hit, exact = false): { a: P; b: Hit } {
    if (b.line && !(exact && b.type === '中点')) { const f = foot(a.p, b.line); if (slides(b.p, f, a.p)) return { a: a.p, b: { p: f, type: '垂直', line: b.line } } }
    if (a.line && b.type && !b.line) { const f = foot(b.p, a.line); if (slides(a.p, f, b.p)) return { a: f, b } }
    return { a: a.p, b }
  }
  return { snapAt, around, pair, px }
}
