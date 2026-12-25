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
const COST: Record<number, number> = { 1: 0, 6: 0, 3: 2, 5: 4, 2: 7, 10: 11 }
const len = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y)
let resolver: any = null, seen: any = null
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
  function snapAt(s: P, r = 22): Hit {
    const w = view().screenToWorld(s), u = px(), all = near(w, r).filter(c => c.type in COST && len(c, w) < r * u)
    let best: any = null, score = Infinity
    for (const c of all) { const k = len(c, w) / u + COST[c.type]; if (k < score - 1e-6) { score = k; best = c } }
    if (!best) return { p: { x: w.x, y: w.y }, type: '' }
    const p = { x: best.x, y: best.y }
    return { p, type: MODE[best.type], line: best.type === 10 || best.type === 2 ? lineAt(p) : undefined }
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
  return { snapAt, pair, px }
}
