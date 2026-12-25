// 拼在读图程序(libredwg-parser-worker.js)最前面。
// 2013 以后的 DWG 把「面域」「三维实体」的形状存在文件的另一个区里，读图程序有时取不出来，形状就整个不见。
// 这里直接从文件里取，按编号对上。只有读图程序没取到时才用
const __sab = (() => {
  function lz(s, size) { // R2004 压缩
    const o = new Uint8Array(size); let i = 0, p = 0, b
    const long = () => { let n = 0; while ((b = s[i++]) === 0) n += 255; return n + b }
    const lit = () => { b = s[i++]; if (b === 0) return 0x0f + long() + 3; if (b <= 0x0f) return b + 3; i--; return 0 } // 返回字面长度
    const two = () => { const a = s[i++], c = s[i++]; return [(a >> 2) | (c << 6), a & 3] }
    const copyLit = n => { while (n-- > 0) o[p++] = s[i++] }
    copyLit(lit())
    while (i < s.length) {
      const op = s[i++]; let len, off, l
      if (op === 0x11) break
      if (op >= 0x40) { len = (op >> 4) - 1; const b2 = s[i++]; off = ((op >> 2) & 3) | (b2 << 2); l = op & 3 }
      else if (op >= 0x20) { len = op & 0x1f; len = len ? len + 2 : long() + 0x1f + 2;[off, l] = two() }
      else { len = op & 7; len = len ? len + 2 : long() + 7 + 2; const hi = (op & 8) << 11;[off, l] = two(); off += hi + 0x3fff }
      off += 1; for (let k = 0; k < len && p < size; k++) { o[p] = o[p - off]; p++ }
      copyLit(l || lit())
    }
    return o.subarray(0, size)
  }
  function section(buf, want) {
    const v = new DataView(buf.buffer, buf.byteOffset, buf.length), u32 = a => v.getUint32(a, true)
    const h = new Uint8Array(0x6c); let r = 1; for (let k = 0; k < 0x6c; k++) { r = (Math.imul(r, 0x343fd) + 0x269ec3) | 0; h[k] = buf[0x80 + k] ^ ((r >> 16) & 255) }
    const hv = new DataView(h.buffer), sys = a => lz(buf.subarray(a + 20, a + 20 + u32(a + 8)), u32(a + 4))
    const pm = sys(Number(hv.getBigUint64(0x54, true)) + 0x100), pv = new DataView(pm.buffer, pm.byteOffset, pm.length), pages = {}
    for (let k = 0, a = 0x100; k + 8 <= pm.length;) { const id = pv.getInt32(k, true), n = pv.getUint32(k + 4, true); k += 8; if (id < 0) k += 16; else pages[id] = a; a += n }
    const im = sys(pages[hv.getUint32(0x5c, true)]), iv = new DataView(im.buffer, im.byteOffset, im.length), names = []
    let q = 20, out = null
    for (let d = iv.getUint32(0, true); d--;) {
      const size = Number(iv.getBigUint64(q, true)), n = iv.getUint32(q + 8, true), max = iv.getUint32(q + 12, true), comp = iv.getUint32(q + 20, true); const name = String.fromCharCode(...im.subarray(q + 32, q + 96)).split('\0')[0]; q += 96; names.push([name, size, n])
      const ps = []; for (let k = 0; k < n; k++, q += 16) ps.push([iv.getUint32(q, true), Number(iv.getBigUint64(q + 8, true))])
      if (name === want) { out = new Uint8Array(Math.max(size, ...ps.map(p => p[1] + max))); for (const [id, st] of ps) { const a = pages[id], m = 0x4164536b ^ a, cs = (u32(a + 8) ^ m) >>> 0; const c = buf.subarray(a + 32, a + 32 + cs); out.set(comp === 2 ? lz(c, max) : c, st) } out = out.subarray(0, size) }
    }
    return { names, out }
  }

  function read(buf) {
    const map = new Map(), { out } = section(buf, 'AcDb:AcDsPrototype_1b')
    if (!out) return map
    const v = new DataView(out.buffer, out.byteOffset, out.length), u = a => v.getUint32(a, true), big = a => Number(v.getBigUint64(a, true))
    const list = u(24), count = u(32), seg = k => { if (k >= count) throw 0; return big(list + 48 + k * 12) }
    const index = seg(u(40)), n = u(index + 48)
    for (let i = 0; i < n; i++) try {
      const a = index + 56 + i * 12, k = u(a); if (!k) continue
      const s = seg(k), rec = s + 48 + u(a + 4), at = s + u(s + 36) * 16 + u(rec + 16)
      let bytes, len = u(at)
      if (len === 0xBB106BB1) { // 很大的形状分成几页存
        const total = big(at + 4), pages = u(at + 12); if (total > 0x7fffffff) continue
        bytes = new Uint8Array(total)
        for (let p = 0; p < pages; p++) { const o = seg(u(at + 36 + p * 8)) + 48; bytes.set(out.subarray(o + 32, o + 32 + big(o + 24)), big(o + 8)) }
      } else bytes = out.slice(at + 4, at + 4 + len)
      if (/^A(CIS|SM) Bin/.test(String.fromCharCode(...bytes.subarray(0, 8)))) map.set(v.getBigUint64(rec + 8, true).toString(16).toUpperCase(), bytes)
    } catch { /* 这一条坏了就跳过，其余照取 */ }
    return map
  }
  let file, map
  return {
    open(b) { file = b instanceof Uint8Array ? b : new Uint8Array(b); map = undefined },
    get(handle) {
      if (!map) { map = new Map(); try { if (/^AC10(2[7-9]|[3-9])/.test(String.fromCharCode(...file.subarray(0, 6)))) map = read(file) } catch (e) { console.warn('实体数据区读取失败', e) } }
      return map.get(String(handle).toUpperCase())
    }
  }
})()
