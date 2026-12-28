import { validateSheets } from './xmind'
import { editor as e } from '../core/editor'
import { type Doc, id } from '../core/model'
import { visit } from '../core/tree'
import { fromBase64, toBase64 } from './assets'
import { desktopApp, native } from './bridge'

export interface RecordInfo {
  key: string
  name: string
  modified: number
  sheets: number
  count: number
  sid: string
  original?: string
  template?: boolean
}
interface Draft extends RecordInfo {
  doc: Doc
}
let opening: Promise<IDBDatabase> | undefined
const memory = new Map<string, Draft>()
let readBlocked = false
function database() {
  return (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('zhitu-library-v1', 1)
    req.onupgradeneeded = () => {
      const db = req.result
      db.createObjectStore('library', { keyPath: 'key' })
      db.createObjectStore('docs')
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error('本地存储正被其他窗口占用。'))
  }))
}
async function io<T>(
  mode: IDBTransactionMode,
  run: (tx: IDBTransaction) => IDBRequest<T> | undefined,
): Promise<T> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['library', 'docs'], mode)
    tx.onabort = () => reject(tx.error)
    tx.onerror = () => reject(tx.error)
    const request = run(tx)
    tx.oncomplete = () => resolve(request?.result as T)
  })
}
export async function listDrafts(): Promise<RecordInfo[]> {
  const items: RecordInfo[] = desktopApp
    ? await native('draftList')
    : await io('readonly', (tx) => tx.objectStore('library').getAll())
  const combined = new Map(items.map((i) => [i.key, i]))
  memory.forEach((value, key) => combined.set(key, value))
  return Array.from(combined.values()).sort((a, b) => b.modified - a.modified)
}
function checkedDraft(doc: Doc | undefined) {
  if (!doc) return
  if (typeof doc.name !== 'string' || !doc.assets || typeof doc.assets !== 'object')
    throw new Error('这份草稿不完整，请从版本快照或 .xmind 副本中恢复。')
  validateSheets(doc.sheets)
  return doc
}
const encodedOriginal = new WeakMap<Uint8Array, string>()
export function serializeDraft(doc: Doc) {
  const assets = Object.fromEntries(Object.entries(doc.assets).map(([name, buf]) => [name, toBase64(buf)]))
  let original: string | undefined
  if (doc.original) {
    original = encodedOriginal.get(doc.original) ?? toBase64(doc.original)
    encodedOriginal.set(doc.original, original)
  }
  return JSON.stringify({ ...doc, assets, original })
}
export function deserializeDraft(data: string) {
  const doc = JSON.parse(data) as Doc
  if (typeof doc.original === 'string') doc.original = fromBase64(doc.original)
  else delete doc.original
  for (const [name, value] of Object.entries(doc.assets)) doc.assets[name] = fromBase64(String(value))
  return checkedDraft(doc)
}
async function read(key: string) {
  if (memory.has(key)) return memory.get(key)!.doc
  if (desktopApp) {
    const data = await native<string>('draftLoad', { key })
    return deserializeDraft(data)
  }
  return checkedDraft(await io<Doc>('readonly', (tx) => tx.objectStore('docs').get(key)))
}
export async function deleteDraft(key: string) {
  if (key === e.get().key) throw new Error('请先切换到其他导图，再删除当前草稿。')
  if (desktopApp) await native('draftDelete', { key })
  else
    await io('readwrite', (tx) => {
      tx.objectStore('docs').delete(key)
      return tx.objectStore('library').delete(key)
    })
  memory.delete(key)
}
let queue = Promise.resolve()
let pending: Draft | undefined
let timer: ReturnType<typeof setTimeout> | undefined
function draft(): Draft {
  const { key, sid, doc } = e.get()
  let count = 0
  for (const sheet of doc.sheets) visit(sheet.rootTopic, () => count++)
  return { key, sid, doc, modified: Date.now(), name: doc.name, sheets: doc.sheets.length, count }
}
function current(data: Draft) {
  return data.key === e.get().key && data.doc === e.get().doc
}
async function persist(data: Draft) {
  const { doc, ...info } = data
  if (current(data)) e.patch({ saved: 'saving' })
  try {
    if (desktopApp) {
      await native('draftStore', { info, data: serializeDraft(doc) })
    } else {
      await io('readwrite', (tx) => {
        tx.objectStore('docs').put(doc, data.key)
        return tx.objectStore('library').put(info)
      })
    }
    if (memory.get(info.key) === data) memory.delete(info.key)
    if (current(data)) e.patch({ saved: 'saved', storageMessage: undefined })
  } catch (error) {
    if (current(data)) {
      e.patch({ saved: 'error', storageMessage: String(error) })
      if (!readBlocked) e.notify('本机草稿写入失败，请及时保存为 .xmind 文件。', true)
      readBlocked = true
    }
  }
}
export function flush() {
  clearTimeout(timer)
  const data = pending
  pending = undefined
  if (data) queue = queue.then(() => persist(data))
  return queue
}
// Updating can restart the entire app. Protect other in-memory drafts too,
// including a failed previous write after the user switched documents.
export async function flushForUpdate() {
  await flush()
  return !pending && !memory.size && e.get().saved !== 'error' && e.get().saved !== 'saving'
}
export function schedule() {
  if (e.get().readonly) return
  if (pending && pending.key !== e.get().key) void flush()
  pending = draft()
  memory.set(pending.key, pending)
  clearTimeout(timer)
  timer = setTimeout(flush, 350)
}
export async function templatesFromLibrary() {
  return (await listDrafts()).filter((record) => record.template)
}
export async function saveTemplate(name: string) {
  const template = draft()
  template.key = id()
  template.original = e.get().key
  template.template = true
  template.name = name.trim() || template.name
  template.doc = { ...template.doc, name: template.name, source: 'new' }
  delete template.doc.original
  memory.set(template.key, template)
  await persist(template)
  if (memory.has(template.key)) throw new Error('本机保存模板失败，请先导出 .xmind 文件。')
  e.notify('已保存至「新建导图」中的我的模板')
}
export async function snapshotDraft() {
  const data = draft()
  data.key = id()
  data.original = e.get().key
  data.name += ' · ' + new Date().toLocaleString('zh-CN')
  memory.set(data.key, data)
  await persist(data)
  if (memory.has(data.key)) throw new Error('未能将版本写入本机。')
  e.notify('已在本机保存版本快照')
}
export async function loadDraft(record: RecordInfo) {
  const doc = await read(record.key)
  if (!doc) throw new Error('此草稿已不存在。')
  await flush()
  e.open(
    record.template ? { ...doc, name: record.name + ' · 副本' } : doc,
    record.original ? id() : record.key,
    record.sid,
  )
  if (record.template) e.notify('已根据模板新建独立文档')
  else if (record.original) e.notify('已从快照恢复为独立副本')
}
export async function initLibrary(skipRestore = false) {
  if (!skipRestore) {
    try {
      const latest = (await listDrafts()).find((x) => !x.original)
      if (latest) {
        try {
          await loadDraft(latest)
        } catch {
          e.notify('上次的草稿无法读取，原草稿已保留。请在「本机草稿」中打开其他版本。', true)
        }
      }
    } catch {
      /* Storage may be unavailable in a private window. */
    }
  }
  e.watch(() => schedule())
  window.addEventListener('pagehide', () => {
    void flush()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) void flush()
  })
  window.addEventListener('beforeunload', (ev) => {
    if (!desktopApp && (pending || e.get().saved === 'error' || e.get().saved === 'saving')) {
      void flush()
      ev.preventDefault()
      ev.returnValue = true
    }
  })
  if (!skipRestore) schedule()
}
