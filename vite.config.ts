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
  // 真彩色的「最接近色号」刚好是 7 时，上游会当成黑白自动色，浅色块变黑块
  patch('fix-near-white', /AcDbEntitiyConverter\.js$/, [
    ['entity.color == null || entity.colorIndex === 7', 'entity.color == null || (entity.colorIndex === 7 && [0, 0xffffff].includes(entity.color & 0xffffff))', 1]
  ])
]
// 离线用：把全部文件列进 sw.js，内容一变版本号就变
const offline = {
  name: 'offline',
  closeBundle() {
    const out = resolve(__dirname, 'dist'), all: string[] = []
    for (const f of ['cad-simple-viewer/dist/mtext-renderer-worker.js', 'libredwg-converter/dist/libredwg-parser-worker.js', 'libredwg-converter/dist/libredwg-web.wasm']) copyFileSync(pkg(f), join(out, 'assets', f.split('/').pop()!))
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
    const h = createHash('sha256'); all.sort().forEach(f => h.update(f).update(readFileSync(join(out, f))))
    writeFileSync(join(out, 'sw.js'), readFileSync(resolve(__dirname, 'tools/sw.js'), 'utf8').replace('__VER__', h.digest('hex').slice(0, 12)).replace('__LIST__', JSON.stringify(['./', ...all.map(f => './' + f)])))
  }
}
export default defineConfig({
  cacheDir: resolve(__dirname, '.vite'),
  root: resolve(__dirname, 'viewer'),
  base: './',
  resolve: { alias: examplePeerPackageAliases(__dirname) },
  build: { target: 'safari17', outDir: resolve(__dirname, 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 9000 },
  plugins: [fixSpline, ...fixColors, measureRealSize, offline]
})
