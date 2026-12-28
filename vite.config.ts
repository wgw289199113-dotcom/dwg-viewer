import { createHash } from 'node:crypto'
import { copyFileSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { defineConfig } from 'vite'
import { examplePeerPackageAliases } from './vite/rollupOutput'

const pkg = (p: string) => resolve(__dirname, 'node_modules/@mlightcad', p).replace(/\\/g, '/')
// 上游问题：样条节点靠得极近时基函数被当成 0，曲线会多连一笔到原点
const fixSpline = {
  name: 'fix-spline-tolerance',
  transform(code: string, id: string) {
    if (!id.replace(/\\/g, '/').endsWith('/AcGeNurbsUtil.js')) return null
    const out = code.replaceAll(' > 1e-10 ?', ' > 0 ?')
    if (out === code && !code.includes(' > 0 ?')) throw new Error('AcGeNurbsUtil.js 变了，样条修正没有生效')
    return { code: out, map: null }
  }
}
// 布局页里量尺寸：引擎给的是纸面长度，这里换成视口里的实物长度（换算在 viewer/paper.ts）
const measureRealSize = {
  name: 'measure-real-size',
  transform(code: string, id: string) {
    if (!/cad-simple-viewer-index-\w+\.js$/.test(id)) return null
    let dist = 0, area = 0
    const out = code
      .replace(/\((\w+), (\w+)\) \{\s+const t = \2\.x - \1\.x, i = \2\.y - \1\.y;\s+return Math\.sqrt\(t \* t \+ i \* i\);/g, (m, a, b) => { dist++; return m.replace('{', `{ if (globalThis.kantuReal) [${a}, ${b}] = globalThis.kantuReal([${a}, ${b}]);`) })
      .replace(/\((\w+)\) \{\s+let e = 0;\s+const t = \1\.length;\s+for \(let i = 0; i < t; i\+\+\) \{\s+const n = \(i \+ 1\) % t;\s+e \+= \1\[i\]\.x \* \1\[n\]\.y, e -= \1\[n\]\.x \* \1\[i\]\.y;\s+\}\s+return Math\.abs\(e\) \/ 2;/g, (m, a) => { area++; return m.replace('{', `{ if (globalThis.kantuReal) ${a} = globalThis.kantuReal(${a});`) })
    if (dist !== 3 || area !== 2) throw new Error(`引擎变了，布局页实物尺寸没有生效（${dist}/${area}）`)
    return { code: out, map: null }
  }
}
// 精确替换；上游代码一变就让构建失败，不会悄悄失效
const patch = (name: string, file: RegExp, pairs: [string, string, number][]) => ({
  name,
  transform(code: string, id: string) {
    if (!file.test(id.replace(/\\/g, '/'))) return null
    for (const [from, to, n] of pairs) {
      const got = code.split(from).length - 1
      if (got !== n) throw new Error(`${name}：上游代码变了（${got}/${n}）`)
      code = code.replaceAll(from, to)
    }
    return { code, map: null }
  }
})
const lin = (v: string) => `((c) => c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))((${v}) / 255)`
const fixColors = [
  // 顶点颜色要先换成线性值，否则填充色整体偏浅
  patch('fix-vertex-colors', /three-renderer\/dist\/index\.js$/, [
    ['const t = (o >> 16 & 255) / 255, i = (o >> 8 & 255) / 255, n = (o & 255) / 255, r = new Float32Array', `const t = ${lin('o >> 16 & 255')}, i = ${lin('o >> 8 & 255')}, n = ${lin('o & 255')}, r = new Float32Array`, 1],
    ['const n = (i >> 16 & 255) / 255, r = (i >> 8 & 255) / 255, s = (i & 255) / 255, a = e + t;', `const n = ${lin('i >> 16 & 255')}, r = ${lin('i >> 8 & 255')}, s = ${lin('i & 255')}, a = e + t;`, 1]
  ]),
  // 文字底色和它自己的字深度几乎一样，显卡分不出前后，字会被自己的底色盖住。
  // 同一个对象内部拉开层次（先画的在下），字放在该对象最上面；始终不超过下一个对象
  patch('fix-text-under-own-mask', /three-renderer\/dist\/index\.js$/, [
    ['re + De++ * fa', 're + ((n) => 0.95 * n / (n + 16))(De++)', 1],
    ['y = ya(g) ?? 0;', 'y = (ya(g) ?? -0.97) + 0.97;', 1]
  ]),
  // 填充只画正面：镜像过的图块里再套图块时，正反算错，填充整块不见。平面图两面都画即可
  patch('fix-mirrored-fills', /three-renderer\/dist\/index\.js$/, [
    ['s = r === "back" ? h.BackSide : h.FrontSide, a = this.resolveMaterialRgb', 's = h.DoubleSide, a = this.resolveMaterialRgb', 1]
  ]),
  // 多行文字按「看得见的字」对齐，开头或结尾的空行会被吃掉，整段字移位、和别的字叠在一起。
  // 第一行字顶固定在 0；最后一行是空行时，底边算到空行为止
  patch('fix-blank-text-lines', /mtext-renderer\/dist\/index\.js$/, [
    ['(p = s.isEmpty() ? 0 : s.max.y, h = p - l);', '(p = s.isEmpty() ? 0 : s.max.y, h = p - l, a.hasLine && !s.isEmpty() && (p = Math.max(p, 0), h >= a.minY - a.baselineY && (h = a.minY)));', 1]
  ]),
  // 加宽字距：AutoCAD 每个字多出来的是「字体平均字宽」的若干倍，原来用的是字高，越往后越偏
  patch('fix-text-tracking', /mtext-renderer\/dist\/index\.js$/, [
    ['return s + (i - 1) * this.currentLayoutFontSize * r / a;', `const f = this.fontManager.loadedFontMap.get(String(this.currentFont).toLowerCase())?.opentypeFont, w = f?.tables?.os2?.xAvgCharWidth / f?.unitsPerEm;
    return s + (i - 1) * this.currentLayoutFontSize * r * (w > 0 ? w * a : 1 / a);`, 1]
  ]),
  // 居中的文字：每段第一行要从「首行缩进」的位置算可用宽度，开头的空格也占位置
  patch('fix-centered-first-line', /mtext-renderer\/dist\/index\.js$/, [
    ['this._currentIndent = 0, this._currentLeftMargin = 0,', 'this._follow = !1, this._currentIndent = 0, this._currentLeftMargin = 0,', 2],
    ['this._maxFontSize = 0, this._maxLayoutFontSize = 0, this._lineHasRenderableChar = !1;', 'this._maxFontSize = 0, this._maxLayoutFontSize = 0, this._lineHasRenderableChar = !1, this._follow = !0;', 1],
    ['this.advanceToNextLine(!1), this._hOffset = this._currentIndent;', 'this.advanceToNextLine(!1), this._hOffset = this._currentIndent, this._follow = !1;', 1],
    ['this._currentLeftMargin + (this.maxLineWidth - s.x) / 2 - r.min.x', `this._currentLeftMargin + (this._follow ? (this.maxLineWidth - s.x) / 2 - r.min.x : ((k) => (this.maxLineWidth + k) / 2 - ((r.min.x - k > 0.2 * this.currentFontSize ? k : r.min.x) + r.max.x) / 2)(this._currentIndent))`, 1]
  ]),
  // 布局页里靠近视口边框时，引擎只认边框、不认里面的线，端点吸不上，量出来会偏
  patch('fix-snap-near-viewport-border', /cad-simple-viewer\/dist\/cad-simple-viewer-index-Dn5_Mw6G\.js$/, [
    ['k.containsPaperPoint(e) && !k.isNearPaperBorder(e, u) &&', 'k.containsPaperPoint(e) &&', 1]
  ]),
  // 真彩色的「最接近色号」刚好是 7 时，上游会当成黑白自动色，浅色块变黑块
  patch('fix-near-white', /AcDbEntitiyConverter\.js$/, [
    ['entity.color == null || entity.colorIndex === 7', 'entity.color == null || (entity.colorIndex === 7 && [0, 0xffffff].includes(entity.color & 0xffffff))', 1]
  ])
]
// 有的图里几个图块都没有名字，按名字找会全部画成同一个。没名字的用编号当名字
const fixWorker = (code: string) => {
  for (const [from, to] of [
    // 「面域」「实体」的形状没取到时，自己从文件里取
    ['_=i.dwg_read_data(r,e);', '_=(__sab.open(r),i.dwg_read_data(r,e));'],
    ['catch{}else f&&(P.data=_.UTF8ToString(f));if(g){', 'catch{}else f&&(P.data=_.UTF8ToString(f));P.sabBytes||P.data||(P.sabBytes=__sab.get(i.handle));if(g){'],
    ['s.name&&(_.name=s.name);const l=e.dwg_dynapi_entity_data(t,"num_owned")', '_.name=s.name||_.name||"NONAME_"+_.handle;const l=e.dwg_dynapi_entity_data(t,"num_owned")'],
    ['_||(_=e.dwg_dynapi_entity_data(t,"block_name"));const l=e.dwg_dynapi_entity_data(t,"ins_pt")', '_||(_=e.dwg_dynapi_entity_data(t,"block_name")||(s?"NONAME_"+e.dwg_ref_get_id(s):""));const l=e.dwg_dynapi_entity_data(t,"ins_pt")']
  ]) {
    if (code.split(from).length !== 2) throw new Error('读图程序变了，修正没有生效')
    code = code.replace(from, () => to)
  }
  return readFileSync(new URL('./viewer/sab.js', import.meta.url), 'utf8') + code
}
// 离线用：把全部文件列进 sw.js，内容一变版本号就变
const offline = {
  name: 'offline',
  closeBundle() {
    const out = resolve(__dirname, 'dist'), all: string[] = []
    for (const f of ['cad-simple-viewer/dist/mtext-renderer-worker.js', 'libredwg-converter/dist/libredwg-parser-worker.js', 'libredwg-converter/dist/libredwg-web.wasm']) copyFileSync(pkg(f), join(out, 'assets', f.split('/').pop()!))
    const pw = join(out, 'assets/libredwg-parser-worker.js'); writeFileSync(pw, fixWorker(readFileSync(pw, 'utf8')))
    // 解析器一启动就要 1 GB 内存，手机会因此闪退；改成先要 64 MB，不够再自动加
    const w = join(out, 'assets/libredwg-web.wasm'), b = readFileSync(w), leb = (i: number) => { let r = 0, s = 0, x; do { x = b[i++]; r |= (x & 127) << s; s += 7 } while (x > 127); return [r, i] }
    let hit = false
    for (let i = 8; i < b.length;) {
      const id = b[i], [n, j] = leb(i + 1)
      if (id === 5) { if (b[j] !== 1 || b[j + 1] !== 1 || leb(j + 2)[0] !== 16384 || leb(j + 2)[1] !== j + 5) throw new Error('解析器变了，内存修正没有生效'); b[j + 2] = 0x80; b[j + 3] = 0x88; b[j + 4] = 0x00; hit = true; break }
      i = j + n
    }
    if (!hit) throw new Error('解析器变了，内存修正没有生效')
    writeFileSync(w, b)
    const walk = (d: string) => { for (const f of readdirSync(join(out, d))) { const p = d ? d + '/' + f : f; statSync(join(out, p)).isDirectory() ? walk(p) : p !== 'sw.js' && !p.endsWith('OFL.txt') && all.push(p) } }
    walk('')
    const list: Record<string, string> = {}
    for (const f of all.sort()) list['./' + f] = createHash('sha256').update(readFileSync(join(out, f))).digest('hex')
    list['./'] = list['./index.html']
    const text = JSON.stringify(list)
    writeFileSync(join(out, 'sw.js'), readFileSync(resolve(__dirname, 'tools/sw.js'), 'utf8').replace('__VER__', createHash('sha256').update(text).digest('hex').slice(0, 12)).replace('__LIST__', () => text))
  }
}
const openPatch = (...args: Parameters<typeof patch>) => {
  const fix = patch(...args)
  let applied = false
  return {
    ...fix,
    buildStart() { applied = false },
    transform(code: string, id: string) {
      const result = fix.transform(code, id)
      if (result) applied = true
      return result
    },
    buildEnd(error?: Error) {
      if (!error && !applied) throw new Error(`${fix.name}：没有找到要替换的引擎模块`)
    }
  }
}
const mobileOpenMemory = [
  // 成功、失败和超时都结束专用解析 Worker。上游已转移输入缓冲。
  openPatch('release-dwg-parser', /libredwg-converter\/lib\/AcDbLibreDwgConverter\.js$/, [
    ['api.execute(data)\n                            // Release worker', 'api.execute(data).finally(() => api.destroy())', 1],
    ['                        // Release worker\n                        api.destroy();\n', '', 1]
  ])
]
export default defineConfig({
  cacheDir: resolve(__dirname, '.vite'),
  define: { __BUILD__: JSON.stringify(process.env.BUILD || new Date().toLocaleString('zh-CN', { timeZone: 'America/Los_Angeles', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })) },
  root: resolve(__dirname, 'viewer'),
  base: './',
  resolve: { alias: examplePeerPackageAliases(__dirname) },
  build: { target: 'safari17', outDir: resolve(__dirname, 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 9000 },
  plugins: [fixSpline, ...fixColors, measureRealSize, ...mobileOpenMemory, offline]
})
