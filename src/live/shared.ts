import * as Y from 'yjs'
import { type Doc, type Sheet, type Topic, groups } from '../core/model'
import { checkPath, MAX_RAW, MAX_PARTS } from '../io/archive'
import { validateSheets, MAX_DEPTH, MAX_TOPICS } from '../io/xmind'

// Stable keys keep an edited topic independent from its position. The order is
// a CRDT sequence, while a separate owner prevents a concurrent move from
// displaying the same subtree twice. Text edits have character granularity.
type Row = Record<string, unknown>
type Value = string | Uint8Array
type Flat = {
  records: Map<string, Row>
  orders: Map<string, string[]>
  text: Map<string, string>
  owners: Map<string, string>
}
const empty = (): Flat => ({ records: new Map(), orders: new Map(), text: new Map(), owners: new Map() })
const prop = (key: string, name: string) => JSON.stringify([key, name])
const nested = ['comments', 'boundaries', 'summaries', 'relationships']
const validRow = (v: unknown): v is Row & { id: string } =>
  !!v && typeof v === 'object' && typeof (v as Row).id === 'string'
function flatten(book: Doc) {
  const flat = empty()
  function list(key: string, field: string, ids: string[]) {
    if (ids.length) flat.orders.set(prop(key, field), ids)
  }
  function record(key: string, data: Row) {
    for (const field of nested) {
      const value = data[field]
      if (!Array.isArray(value) || !value.every(validRow) || !value.length) continue
      const ids = value.map((item) => item.id)
      if (new Set(ids).size !== ids.length) continue
      list(key, field, ids)
      for (const item of value) flat.records.set(prop(prop(key, field), item.id), item)
      delete data[field]
    }
    flat.records.set(key, data)
  }
  function walk(node: Topic, parent: string) {
    const key = 'n' + node.id
    const { children, title, ...fields } = node
    flat.text.set(key, title)
    flat.owners.set(node.id, parent)
    if (children) {
      const other = { ...children }
      for (const g of groups) {
        const kids = children[g] ?? []
        if (kids.length) {
          list(
            key,
            g,
            kids.map((c) => c.id),
          )
          for (const kid of kids) walk(kid, prop(key, g))
        }
        delete other[g]
      }
      if (Object.keys(other).length) (fields as Row).children = other
    }
    record(key, fields)
  }
  const { sheets, assets, original: _original, ...meta } = book
  flat.records.set('book', meta)
  flat.records.set('assets', { ...assets })
  list(
    'book',
    'sheets',
    sheets.map((s) => s.id),
  )
  for (const { rootTopic, ...sheet } of sheets) {
    const key = 's' + sheet.id
    record(key, { ...sheet, rootTopic: rootTopic.id })
    walk(rootTopic, key)
  }
  return flat
}
function changeRange<T>(a: ArrayLike<T>, b: ArrayLike<T>) {
  let start = 0,
    end = 0
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++
  while (end < Math.min(a.length, b.length) - start && a[a.length - end - 1] === b[b.length - end - 1]) end++
  return { start, remove: a.length - start - end, until: b.length - end }
}
const local = Symbol('local')
const received = Symbol('received')
function diff<V>(
  before: Map<string, V>,
  after: Map<string, V>,
  fn: (key: string, from: V | undefined, to: V | undefined) => void,
) {
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(key),
      b = after.get(key)
    if (a !== b) fn(key, a, b)
  }
}

export class SharedBook {
  private doc = new Y.Doc()
  private undoer = new Y.UndoManager(this.doc, { trackedOrigins: new Set([local]), captureTimeout: Infinity })
  private flat = empty()
  private readonly original?: Uint8Array
  onUpdate?: (bytes: Uint8Array) => void
  constructor(seed?: Doc) {
    this.original = seed?.original
    this.doc.on('update', (bytes, origin) => {
      if (origin !== received) this.onUpdate?.(bytes)
    })
    if (seed) this.write(seed, false, true)
  }
  snapshot() {
    return Y.encodeStateAsUpdate(this.doc)
  }
  vector() {
    return Y.encodeStateVector(this.doc)
  }
  delta(vector: Uint8Array) {
    return Y.encodeStateAsUpdate(this.doc, vector)
  }
  close() {
    this.undoer.destroy()
    this.doc.destroy()
  }
  private order(key: string) {
    return this.doc.getArray<string>('list' + key)
  }
  private table(key: string) {
    return this.doc.getMap<Value>('row' + key)
  }
  private get owners() {
    return this.doc.getMap<string>('owner')
  }
  write(book: Doc, merge = false, seed = false) {
    const prev = this.flat,
      next = flatten(book)
    if (!merge) this.undoer.stopCapturing()
    this.doc.transact(
      () => {
        diff(prev.records, next.records, (key, from = {}, to = {}) => {
          const map = this.table(key)
          for (const field of new Set([...Object.keys(from), ...Object.keys(to)])) {
            const a = Object.hasOwn(from, field) ? from[field] : undefined
            const b = Object.hasOwn(to, field) ? to[field] : undefined
            if (a === b) continue
            if (b === undefined) {
              map.delete(field)
              continue
            }
            const serialized = key === 'assets' ? (b as Uint8Array) : JSON.stringify(b)
            if (serialized !== map.get(field)) map.set(field, serialized)
          }
        })
        diff(prev.text, next.text, (key, from = '', to = '') => {
          // Use Unicode code points so a replacement never splits a surrogate pair.
          const a = Array.from(from),
            b = Array.from(to)
          const { start, remove, until } = changeRange(a, b)
          const text = this.doc.getText('title' + key)
          const offset = a.slice(0, start).join('').length
          if (remove) text.delete(offset, a.slice(start, start + remove).join('').length)
          if (until > start) text.insert(offset, b.slice(start, until).join(''))
        })
        diff(prev.orders, next.orders, (key, from = [], to = []) => {
          const { start, remove, until } = changeRange(from, to)
          if (!remove && until === start) return
          const seq = this.order(key)
          // Translate visible offsets back to the shared sequence if a concurrent
          // move left hidden duplicates. Unrelated inserts retain their identity.
          const raw = seq.toArray()
          if (raw.length !== from.length || raw.some((v, i) => v !== from[i])) {
            if (raw.length) seq.delete(0, raw.length)
            if (to.length) seq.insert(0, to)
            return
          }
          if (remove) seq.delete(start, remove)
          if (until > start) seq.insert(start, to.slice(start, until))
        })
        diff(prev.owners, next.owners, (key, _, value) => {
          if (value === undefined) this.owners.delete(key)
          else this.owners.set(key, value)
        })
      },
      seed ? received : local,
    )
    this.flat = next
    if (this.undoer.undoStack.length > 100) this.undoer.undoStack.shift()
  }
  // The server broadcasts to the sender too. Do not rebuild the editor's
  // document for these echoes or split one typing action into multiple undos.
  applyIfChanged(updates: Uint8Array[]) {
    let changed = false
    const update = () => {
      changed = true
    }
    this.doc.on('update', update)
    try {
      for (const data of updates) Y.applyUpdate(this.doc, data, received)
      if (changed) return this.read()
    } finally {
      this.doc.off('update', update)
    }
  }
  apply(updates: Uint8Array[]) {
    for (const message of updates) Y.applyUpdate(this.doc, message, received)
    return this.read()
  }
  history(redo: boolean) {
    if (redo) this.undoer.redo()
    else this.undoer.undo()
    return this.read()
  }
  read() {
    const invalid = () => new Error('收到的协作数据无效，已保留上次可用的本机内容。')
    const data = (key: string): Row => {
      const entries = Array.from(this.table(key), ([field, v]) => {
        if (typeof v !== 'string' || ['__proto__', 'constructor', 'prototype'].includes(field)) throw invalid()
        return [field, JSON.parse(v)]
      })
      return Object.fromEntries(entries)
    }
    const list = (key: string, field: string) => {
      const name = prop(key, field)
      if (!this.doc.share.has('list' + name)) return []
      const seq = this.order(name)
      if (seq.length > MAX_TOPICS * 2) throw invalid()
      return Array.from(new Set(seq.toArray().filter((v) => typeof v === 'string')))
    }
    const entity = (key: string): Row => {
      const obj = data(key)
      for (const field of nested) {
        const ids = list(key, field)
        if (ids.length) obj[field] = ids.map((k) => data(prop(prop(key, field), k))).filter(validRow)
      }
      return obj
    }
    const seen = new Set<string>()
    const walk = (id: string, depth: number): Topic => {
      if (depth > MAX_DEPTH || seen.size >= MAX_TOPICS || seen.has(id)) throw invalid()
      seen.add(id)
      const key = 'n' + id
      const row = entity(key)
      if (row.id !== id) throw invalid()
      const t = { ...row, title: this.doc.getText('title' + key).toString() } as Topic
      for (const g of groups) {
        const owner = prop(key, g)
        const ids = list(key, g).filter((k) => !seen.has(k) && this.owners.get(k) === owner)
        if (ids.length) (t.children ??= {})[g] = ids.map((k) => walk(k, depth + 1))
      }
      return t
    }
    const sheets = list('book', 'sheets').map((id) => {
      const sheet = entity('s' + id)
      if (sheet.id !== id || typeof sheet.rootTopic !== 'string') throw invalid()
      return { ...sheet, rootTopic: walk(sheet.rootTopic, 0) } as Sheet
    })
    // Recover two simultaneously moved branches that became a parent cycle.
    // The same lexical root is chosen by every replica.
    if (sheets.length && this.owners.size > seen.size) {
      for (const id of Array.from(this.owners.keys()).sort()) {
        if (seen.has(id)) continue
        const root = sheets[0].rootTopic
        ;((root.children ??= {}).detached ??= []).push(walk(id, 1))
      }
    }
    const assets = this.table('assets')
    if (assets.size > MAX_PARTS) throw invalid()
    let raw = 0
    const entries = Array.from(assets, ([name, bytes]) => {
      checkPath(name)
      if (!(bytes instanceof Uint8Array) || (raw += bytes.length) > MAX_RAW) throw invalid()
      return [name, bytes]
    })
    const info = data('book')
    if (typeof info.name !== 'string' || !['modern', 'classic', 'text', 'new'].includes(String(info.source)))
      throw invalid()
    delete info.original
    const result = {
      ...info,
      sheets: validateSheets(sheets),
      assets: Object.fromEntries(entries),
      ...(this.original ? { original: this.original } : {}),
    } as Doc
    this.flat = flatten(result)
    return result
  }
}
export function mergeUpdates(bytes: Uint8Array[]) {
  return bytes.length === 1 ? bytes[0] : Y.mergeUpdates(bytes)
}
