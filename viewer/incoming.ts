/**
 * 接收图纸：文件、粘贴、快捷指令放进剪贴板的内容。
 * 快捷指令的格式：第一行文件名，后面是 Base64。全程在手机里，不联网。
 */
export type Got = { name: string; buf: ArrayBuffer }
/** 2000 年以后的 DWG 都以 AC10 开头，更早的是 AC1.x 或 AC2.x；DXF 是文字 */
export function isDrawing(buf: ArrayBuffer, name = '') {
  const s = String.fromCharCode(...new Uint8Array(buf, 0, Math.min(22, buf.byteLength)))
  return /^AC(10|1\.|2\.)/.test(s) || /^AutoCAD Binary DXF/.test(s) || (/\.dxf$/i.test(name) && /^\s*(0|999)\s/.test(s))
}
export function decode(text: string): Got | null {
  let body = text.trim(), name = '微信图纸.dwg'
  // 第一行是文件名。iPhone 的快捷指令给的名字常常不带 .dwg，不能靠后缀认；Base64 换行时第一行不会这么短、也很少带别的字符
  const nl = body.indexOf('\n'), first = body.slice(0, Math.max(nl, 0)).trim()
  if (first && first.length < 300 && (/\.(dwg|dxf)$/i.test(first) || !/^(data:|QUMx|[A-Za-z0-9+/]{60,}$)/.test(first))) { name = first.split(/[\\/]/).pop()!; if (!/\.(dwg|dxf)$/i.test(name)) name += '.dwg'; body = body.slice(nl + 1) }
  body = body.replace(/^data:[^,]{0,80};base64,/, '')
  if (/\s/.test(body)) body = body.replace(/\s+/g, '')
  if (body.length < 128 || body.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.slice(0, 4096))) return null
  const pad = body.endsWith('==') ? 2 : body.endsWith('=') ? 1 : 0, out = new Uint8Array(body.length / 4 * 3 - pad)
  try {
    // 分段解，避免大图一次占两份内存
    for (let i = 0, o = 0; i < body.length; i += 262144) { const s = atob(body.slice(i, i + 262144)); for (let k = 0; k < s.length; k++) out[o++] = s.charCodeAt(k) }
  } catch { return null }
  if (!isDrawing(out.buffer, name) && isDrawing(out.buffer, 'x.dxf')) name = name.replace(/\.dwg$/i, '') + '.dxf'
  return isDrawing(out.buffer, name) ? { name, buf: out.buffer } : null
}
/** Safari 偶尔第一次读文件会报「找不到」，隔一会儿再读就好 */
export async function read(f: File): Promise<ArrayBuffer | null> {
  for (let i = 0; i < 6; i++) try { return await f.arrayBuffer() } catch (e) { console.warn('读文件重试', i, String(e)); await new Promise(r => setTimeout(r, 200 * (i + 1))) }
  return null
}
export async function fromTransfer(dt: DataTransfer | null): Promise<Got | null> {
  for (const f of [...(dt?.files ?? [])]) { const buf = await read(f); if (buf && isDrawing(buf, f.name)) return { name: f.name || '微信图纸.dwg', buf } }
  return decode(dt?.getData('text/plain') ?? '')
}
/** 有内容但认不出来时，回报长度，好分清是没有图纸还是没传完整 */
export const fromClipboard = async () => { const t = await navigator.clipboard.readText(); return { got: decode(t), size: t.length } }
/** 快捷指令把图纸直接放在网址 # 后面：#n=文件名&b=Base64。# 后面的内容只留在手机里，浏览器不会发给网站 */
export function fromHash(): Got | null | undefined {
  const m = /^#n=([^&]*)&b=/.exec(location.hash)
  if (!m) return undefined
  const body = location.hash.slice(m[0].length)
  history.replaceState(null, '', location.pathname)
  let name = '微信图纸'; try { name = decodeURIComponent(m[1]) || name } catch {}
  if (!/\.(dwg|dxf)$/i.test(name)) name += '.dwg'
  return decode(name.replace(/[\r\n]/g, ' ') + '\n' + (body.includes('%') ? decodeURIComponent(body) : body))
}
