/**
 * 布局页量尺寸：把纸面上的点换成模型里的真实坐标。
 * 有的点落在视口外（比如吸附到尺寸线上）时，只要沾到的视口比例都一样，也按这个比例换算。
 * 认不准比例时 paperNote 返回 paper，标签上写明是纸面尺寸，绝不默默给一个偏小的数。
 */
type Pt = { x: number; y: number }
let pick: (pts: Pt[]) => { w?: any; note: '' | 'paper' | 'cross' } = () => ({ note: '' })
export const paperNote = (pts: Pt[]) => pick(pts).note
export function measureThroughViewports(view: () => any) {
  const size = (w: any) => w.viewport.width * w.viewport.height
  const scale = (w: any) => { const o = w.paperPointToModel({ x: 0, y: 0 }), x = w.paperPointToModel({ x: 1, y: 0 }); return Math.hypot(x.x - o.x, x.y - o.y) }
  const alike = (l: any[]) => { const k = l.map(scale); return k.every(x => Math.abs(x / k[0] - 1) < 1e-4) }
  const away = (r: any, p: Pt) => Math.hypot(Math.max(0, Math.abs(p.x - r.centerPoint.x) - r.width / 2), Math.max(0, Math.abs(p.y - r.centerPoint.y) - r.height / 2))
  pick = pts => {
    const v = view(), layout = v?.activeLayoutView
    if (!layout || layout.layoutBtrId === v._scene.modelSpaceBtrId) return { note: '' }
    const all = [...(layout.viewportViews ?? [])].sort((a: any, b: any) => size(a) - size(b))
    if (!all.length) return { note: '' }
    const cover = pts.map(p => all.filter(w => w.containsPaperPoint(p))), inside = cover.filter(c => c.length)
    const top = inside.map(c => c[0])
    if (!top.length || !alike(top)) return { note: 'paper' }
    const whole = all.find(w => cover.every(c => c.includes(w)))
    // 小视图叠在大视图上、两点分属不同比例的情况，上面已经排除
    if (whole && alike([whole, top[0]])) return { w: whole, note: '' }
    // 落在视口外的点，离它最近的视图也得是同一个比例，才敢按这个比例换算
    const near = pts.filter((_, i) => !cover[i].length).map(p => all.map(w => [away(w.viewport, p), w] as const).sort((a, b) => a[0] - b[0])[0][1])
    if (!alike([...inside.flat(), ...near])) return { note: 'paper' }
    const same = top.every(w => { const a = w.paperPointToModel(pts[0]), b = top[0].paperPointToModel(pts[0]); return Math.hypot(a.x - b.x, a.y - b.y) < scale(w) * size(w) ** 0.5 * 1e-3 })
    return { w: top[0], note: same ? '' : 'cross' }
  }
  ;(globalThis as any).kantuReal = (pts: Pt[]) => { const { w } = pick(pts); return w ? pts.map(p => w.paperPointToModel(p)) : pts }
}
