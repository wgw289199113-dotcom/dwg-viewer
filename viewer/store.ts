/** 图纸副本、标记、看图位置都只存在这台手机的浏览器数据库里 */
export type Rec = { id: string; name: string; size: number; time: number; marks?: unknown[]; view?: number[]; layout?: string; src?: number }
const db = new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open('dwg-phone', 1)
  r.onupgradeneeded = () => { r.result.createObjectStore('meta', { keyPath: 'id' }); r.result.createObjectStore('data') }
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error)
})
async function run<T>(stores: string[], mode: IDBTransactionMode, f: (t: IDBTransaction) => IDBRequest | void): Promise<T> {
  const t = (await db).transaction(stores, mode)
  return new Promise((ok, no) => { const r = f(t); t.oncomplete = () => ok((r as IDBRequest)?.result as T); t.onerror = t.onabort = () => no(t.error) })
}
export const list = async () => (await run<Rec[]>(['meta'], 'readonly', t => t.objectStore('meta').getAll())).sort((a, b) => b.time - a.time)
export const get = (id: string) => run<Rec | undefined>(['meta'], 'readonly', t => t.objectStore('meta').get(id))
export const data = (id: string) => run<ArrayBuffer | undefined>(['data'], 'readonly', t => t.objectStore('data').get(id))
export const save = (r: Rec, buf?: ArrayBuffer) => run<void>(['meta', 'data'], 'readwrite', t => { t.objectStore('meta').put(r); if (buf) t.objectStore('data').put(buf, r.id) })
export const drop = (id: string) => run<void>(['meta', 'data'], 'readwrite', t => { t.objectStore('meta').delete(id); t.objectStore('data').delete(id) })
export async function hash(buf: ArrayBuffer) {
  if (crypto.subtle) return [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join('')
  let h = 2166136261; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i++) h = Math.imul(h ^ u[i], 16777619)
  return 'f' + (h >>> 0).toString(16) + '-' + u.length
}
