import { checkBook } from './limits'
import type { AgentMode } from './agent'
import type { QueryOptions } from './filter'
import { produce } from 'immer'
import { useSyncExternalStore } from 'react'
import {
  type Doc,
  type Sheet,
  type Topic,
  type Design,
  type Structure,
  type Point,
  type Task,
  type Properties,
  type Annotation,
  newSheet,
  newTopic,
  id,
  setMarker,
  taskMarkers,
  taskProgress,
  setTitle,
  setStyle,
  structures,
  noteOf,
  setNote,
  clamp,
} from './model'
import {
  type Entry,
  type Fragment,
  indexTree,
  children,
  visit,
  pathTo,
  floatTopics,
  addSibling,
  addGroup,
  moveTopics,
  groupOf,
  removeTopics,
  pruneDependencies,
  reorder,
  insert,
  wrapTopics,
  cloneSheet,
  removeDecoration,
  findDecoration,
  fragment,
  cloneFragment,
} from './tree'
import { designOf, lookFor, nativeStyle } from './design'
import { fromTemplate } from './templates'
import { importResources, referencedAssets, planMerge } from './combine'
import { eraseExtension, providers } from './extensions'

export type Panel = 'map' | 'style' | 'markers' | 'info' | 'task' | 'comments' | 'ai' | 'relation' | null
export type View = 'map' | 'outline' | 'board' | 'gantt'
export type Modal =
  | 'manual'
  | 'compatibility'
  | 'compare'
  | 'licenses'
  | 'ideas'
  | 'richTitle'
  | 'richNote'
  | 'template'
  | 'print'
  | 'math'
  | 'audio'
  | 'merge'
  | 'new'
  | 'library'
  | 'rename'
  | 'shortcuts'
  | 'export'
  | 'collab'
  | 'link'
  | 'about'
  | 'updates'
  | 'aiSetup'
  | 'agentSetup'
  | 'aiStudio'
  | 'paste'
  | 'help'
  | 'image'
  | 'confirm'
  | null
export type Reveal = {
  kind: 'fit' | 'show' | 'center' | 'scale' | 'step' | 'origin'
  target?: string
  value?: number
}
interface Snapshot {
  doc: Doc
  sid: string
  ids: string[]
}
interface HistoryEntry {
  before: Snapshot
  after: Snapshot
  tag?: string
  time: number
}
export type EditorChange = (next: Doc, prev: Doc, mode: 'edit' | 'switch' | 'remote', merge: boolean) => void
export interface Session extends Snapshot {
  key: string
  view: View
  panel: Panel
  modal: Modal
  aiIntent?: { mode?: AgentMode; cards?: boolean; template?: number; art?: 'sticker' | 'cutout' }
  decor?: string
  editing?: { id: string; replace?: string; added?: boolean }
  editSheet?: string
  linkFrom?: string
  search: boolean
  query: string
  filters?: QueryOptions
  reveal: Reveal
  zoom: number
  toast?: { text: string; error?: boolean }
  focus?: string
  zen: boolean
  presenting: boolean
  saved: 'pending' | 'saving' | 'saved' | 'error'
  storageMessage?: string
  history: number
  future: number
  readonly: boolean
  sessionName?: string
  confirm?: { title: string; message: string; button: string; run: () => void }
  menu?: { x: number; y: number; kind: 'canvas' | 'topic' | 'sheet' | 'decoration'; id?: string; at?: Point }
}
const snapshot = (s: Session): Snapshot => ({ doc: s.doc, sid: s.sid, ids: s.ids })
const sheetFor = (s: Snapshot) => s.doc.sheets.find((t) => t.id === s.sid) ?? s.doc.sheets[0]
const firstSheet = (doc: Doc) => doc.sheets.find((s) => s.id === doc.metadata?.activeSheetId) ?? doc.sheets[0]
const indexCache = new WeakMap<Topic, Map<string, Entry>>()
export function lookup(root: Topic) {
  let idx = indexCache.get(root)
  if (!idx) {
    idx = indexTree(root)
    indexCache.set(root, idx)
  }
  return idx
}
export const getSheet = sheetFor
export function selected(s: Session) {
  const sheet = sheetFor(s)
  return lookup(sheet.rootTopic).get(s.ids.at(-1) ?? '')?.node ?? sheet.rootTopic
}
export class Editor {
  private listeners = new Set<() => void>()
  private changes = new Set<EditorChange>()
  private back: HistoryEntry[] = []
  private ahead: HistoryEntry[] = []
  private timer?: ReturnType<typeof setTimeout>
  private state: Session
  clipboard?: Fragment
  brush?: { properties: Properties; width?: number }
  onSwitch?: () => void
  private viewerFolds = new Map<string, boolean>()
  private sharedHistory?: (redo: boolean) => Doc
  setSharedHistory(history?: (redo: boolean) => Doc) {
    this.sharedHistory = history
    this.back = []
    this.ahead = []
    this.patch({ history: 0, future: 0 })
  }
  constructor(doc: Doc = fromTemplate(1)) {
    const sheet = firstSheet(doc)
    this.state = {
      doc,
      key: id(),
      sid: sheet.id,
      ids: [],
      view: 'map',
      panel: typeof window !== 'undefined' && window.innerWidth < 1090 ? null : 'map',
      modal: null,
      search: false,
      query: '',
      reveal: { kind: 'fit' },
      zoom: 1,
      zen: false,
      presenting: false,
      saved: 'pending',
      history: 0,
      future: 0,
      readonly: false,
    }
  }
  get = () => this.state
  get sheet() {
    return sheetFor(this.state)
  }
  get node() {
    return selected(this.state)
  }
  get index() {
    return lookup(this.sheet.rootTopic)
  }
  get ids() {
    return this.state.ids.length ? this.state.ids : [this.sheet.rootTopic.id]
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  watch(fn: EditorChange) {
    this.changes.add(fn)
    return () => {
      this.changes.delete(fn)
    }
  }
  patch = (patch: Partial<Session>) => {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach((fn) => fn())
  }
  private setSnapshot(
    next: Snapshot,
    mode: 'edit' | 'switch' | 'remote' = 'edit',
    more: Partial<Session> = {},
    merge = false,
  ) {
    const prev = this.state.doc
    const sheet = sheetFor(next)
    const index = lookup(sheet.rootTopic)
    const focus = this.state.focus
    const decor = this.state.decor
    this.patch({
      ...next,
      sid: sheet.id,
      ids: next.ids.filter((i) => index.has(i)),
      focus: focus && index.has(focus) ? focus : undefined,
      decor: decor && findDecoration(sheet, decor) ? decor : undefined,
      history: this.back.length,
      future: this.ahead.length,
      saved: 'pending',
      ...more,
    })
    if (prev !== next.doc || mode === 'switch') this.changes.forEach((cb) => cb(next.doc, prev, mode, merge))
  }
  open(doc: Doc, key = id(), sid?: string, readonly = false) {
    this.onSwitch?.()
    this.viewerFolds.clear()
    this.back = []
    this.ahead = []
    const sheet = doc.sheets.find((s) => s.id === sid) ?? firstSheet(doc)
    this.setSnapshot({ doc, sid: sheet.id, ids: [] }, 'switch', {
      key,
      modal: null,
      aiIntent: undefined,
      view: 'map',
      editing: undefined,
      focus: undefined,
      decor: undefined,
      editSheet: undefined,
      menu: undefined,
      reveal: { kind: 'fit' },
      panel: this.state.panel ? 'map' : null,
      search: false,
      query: '',
      filters: undefined,
      zen: false,
      presenting: false,
      linkFrom: undefined,
      readonly,
      sessionName: undefined,
    })
    if (!readonly && !sid && doc.source === 'new' && this.index.size === 1) this.startEdit(sheet.rootTopic.id)
  }
  remote(doc: Doc) {
    const editing = this.state.editing
    if (this.state.readonly && this.viewerFolds.size) {
      doc = produce(doc, (draft) => {
        for (const s of draft.sheets)
          visit(s.rootTopic, ({ node }) => {
            const folded = this.viewerFolds.get(node.id)
            if (folded) node.branch = 'folded'
            else if (folded === false) delete node.branch
          })
      })
    }
    const snapshot = { doc, sid: this.state.sid, ids: this.state.ids }
    this.setSnapshot(
      snapshot,
      'remote',
      editing && !lookup(sheetFor(snapshot).rootTopic).has(editing.id) ? { editing: undefined } : {},
    )
  }
  writable() {
    if (this.state.readonly) {
      this.notify('你正在以只读方式查看这份导图')
      return false
    }
    return true
  }
  change(
    fn: (sheet: Sheet, doc: Doc) => void | boolean,
    opts: { ids?: string[]; sid?: string; tag?: string; fit?: boolean } = {},
  ) {
    if (!this.writable()) return false
    const before = snapshot(this.state)
    let discard = false
    let doc = produce(before.doc, (draft) => {
      const sheet = draft.sheets.find((t) => t.id === before.sid) ?? draft.sheets[0]
      discard = fn(sheet, draft) === false
    })
    if (discard || before.doc === doc) return false
    try {
      checkBook(doc.sheets)
    } catch (error) {
      this.error(error)
      return false
    }
    // Keep opaque imported files, but don't silently package a removed picture,
    // voice note or attachment when the last topic referencing it disappears.
    if (Object.keys(before.doc.assets).length) {
      const previousFiles = referencedAssets(before.doc.sheets, before.doc.assets)
      const kept = referencedAssets(doc.sheets, previousFiles)
      const removed = Object.keys(previousFiles).filter((k) => !Object.hasOwn(kept, k))
      if (removed.length)
        doc = produce(doc, (draft) => {
          for (const path of removed) delete draft.assets[path]
        })
    }
    const after = { doc, sid: opts.sid ?? before.sid, ids: opts.ids ?? before.ids }
    const previous = this.back.at(-1)
    const time = Date.now()
    const merge =
      !!opts.tag &&
      opts.tag === previous?.tag &&
      previous.after.doc === before.doc &&
      (time - previous.time < 850 || opts.tag.startsWith('add:'))
    if (merge) {
      previous.after = after
      previous.time = time
    } else {
      this.back.push({ before, after, time, tag: opts.tag })
      if (this.back.length > 100) this.back.shift()
    }
    this.ahead = []
    this.setSnapshot(after, 'edit', opts.fit ? { reveal: { kind: 'fit' } } : {}, merge)
    return true
  }
  history = (redo = false) => {
    if (!this.writable()) return
    const from = redo ? this.ahead : this.back,
      to = redo ? this.back : this.ahead
    const entry = from.pop()
    if (!entry) return
    to.push(entry)
    const target = redo ? entry.after : entry.before
    const doc = this.sharedHistory ? this.sharedHistory(redo) : target.doc
    this.setSnapshot({ ...target, doc }, this.sharedHistory ? 'remote' : 'edit', {
      editing: undefined,
      decor: undefined,
      linkFrom: undefined,
      menu: undefined,
      reveal:
        target.sid === this.state.sid && target.ids.length
          ? { kind: 'show', target: target.ids.at(-1) }
          : { kind: 'fit' },
    })
  }
  notify = (text: string, error = false) => {
    clearTimeout(this.timer)
    this.patch({ toast: { text, error } })
    this.timer = setTimeout(() => this.patch({ toast: undefined }), error ? 5500 : 2600)
  }
  error = (err: unknown) => {
    if (err instanceof DOMException && err.name === 'AbortError') return
    this.notify(err instanceof Error ? err.message : '操作未完成，请重试。', true)
  }
  confirm(title: string, message: string, button: string, run: () => void) {
    this.patch({ modal: 'confirm', confirm: { title, message, button, run }, menu: undefined })
  }
  show = (modal: Modal) => this.patch({ modal, menu: undefined })
  ai = (mode?: AgentMode, options?: Omit<NonNullable<Session['aiIntent']>, 'mode'>) => {
    this.patch({ panel: 'ai', zen: false, modal: 'aiStudio', menu: undefined, aiIntent: { mode, ...options } })
  }
  reveal = (kind: Reveal['kind'] = 'fit', value?: number, target?: string) =>
    this.patch({ reveal: { kind, value, target } })
  switchView = (view: View) => {
    const { panel } = this.state
    this.patch({
      view,
      menu: undefined,
      editing: undefined,
      decor: undefined,
      linkFrom: undefined,
      reveal: { kind: 'fit' },
      panel:
        view === 'map'
          ? panel === 'task' && !this.state.ids.length
            ? 'map'
            : panel
          : panel === 'map' || panel === 'style' || panel === 'relation'
            ? null
            : panel,
    })
  }
  panel = (panel: Panel) => this.patch({ panel, menu: undefined })
  select = (ids: string[], show = false) => {
    const { panel } = this.state
    const nextPanel =
      panel === 'relation' ||
      (panel && !ids.length && !['ai', 'comments'].includes(panel) && this.state.view === 'map')
        ? 'map'
        : panel
    this.patch({
      ids,
      decor: undefined,
      menu: undefined,
      panel: nextPanel,
      ...(show && ids.length ? { reveal: { kind: 'show', target: ids.at(-1) } } : {}),
    })
  }
  pick(tid: string, opts: { multi?: boolean; range?: boolean; show?: boolean } = {}) {
    const { ids, linkFrom } = this.state
    if (linkFrom) {
      if (tid === linkFrom) {
        this.notify('请再选择另一个主题')
        return
      }
      this.addRelation(linkFrom, tid)
      return
    }
    const target = this.index.get(tid),
      prev = this.index.get(ids.at(-1) ?? '')
    if (
      opts.range &&
      target?.parent &&
      prev?.parent === target.parent &&
      target.group === 'attached' &&
      prev.group === 'attached'
    ) {
      const start = Math.min(target.index, prev.index),
        end = Math.max(target.index, prev.index)
      const range = children(target.parent)
        .slice(start, end + 1)
        .map((n) => n.id)
      this.select(target.index < prev.index ? range.reverse() : range, opts.show)
    } else
      this.select(
        opts.multi ? (ids.includes(tid) ? ids.filter((i) => i !== tid) : [...ids, tid]) : [tid],
        opts.show,
      )
  }
  jump = (tid: string, sid?: string) => {
    if (sid && sid !== this.state.sid) this.switchSheet(sid)
    if (!this.index.has(tid)) return
    const path = pathTo(this.index, tid).slice(0, -1)
    if (path.some((n) => n.branch === 'folded')) {
      this.setFolds(path.map((n) => [n.id, false]))
    }
    if (this.state.focus && !path.some((n) => n.id === this.state.focus)) this.patch({ focus: undefined })
    this.select([tid])
    this.reveal('center', undefined, tid)
  }
  switchSheet = (sid: string) => {
    if (this.state.sid === sid) return
    this.patch({
      sid,
      ids: [],
      decor: undefined,
      editing: undefined,
      linkFrom: undefined,
      menu: undefined,
      focus: undefined,
      reveal: { kind: 'fit' },
      panel: this.state.panel && this.state.view === 'map' ? 'map' : null,
    })
  }
  addSheet = (duplicate?: string) => {
    const prev = this.state.doc.sheets.find((s) => s.id === duplicate)
    const sheet = prev ? cloneSheet(prev) : newSheet('画布 ' + (this.state.doc.sheets.length + 1))
    if (
      this.change(
        (_, doc) => {
          doc.sheets.push(sheet)
        },
        { sid: sheet.id, ids: [], fit: true },
      )
    ) {
      this.patch({ focus: undefined, menu: undefined, view: 'map', panel: this.state.panel ? 'map' : null })
      if (!prev) this.startEdit(sheet.rootTopic.id)
    }
  }
  deleteSheet(sid: string) {
    const sheets = this.state.doc.sheets,
      i = sheets.findIndex((s) => s.id === sid)
    if (sheets.length <= 1 || i < 0) return
    this.confirm(
      '删除画布',
      '确定删除「' + sheets[i].title + '」和其中的所有主题吗？可通过撤销恢复。',
      '删除',
      () => {
        const next = sid === this.state.sid ? (sheets[i - 1] ?? sheets[i + 1]).id : this.state.sid
        this.change(
          (_, doc) => {
            doc.sheets = doc.sheets.filter((s) => s.id !== sid)
          },
          { ids: [], sid: next, fit: true },
        )
      },
    )
  }
  startEdit(tid = this.node.id, replace?: string, added = false) {
    if (!this.writable()) return
    this.select([tid], true)
    this.patch({ editing: { id: tid, replace, added }, menu: undefined })
  }
  endEdit = (text?: string) => {
    const { editing } = this.state
    if (!editing) return
    this.patch({ editing: undefined })
    if (text === undefined) {
      if (editing.added && this.back.at(-1)?.tag === 'add:' + editing.id) this.history()
      return
    }
    const title = text.trim() || (editing.added ? '新主题' : (this.index.get(editing.id)?.node.title ?? '未命名'))
    if (title === this.index.get(editing.id)?.node.title) return
    this.update((t) => setTitle(t, title), [editing.id], editing.added ? 'add:' + editing.id : undefined)
    this.reveal('show', undefined, editing.id)
  }
  update(fn: (t: Topic) => void, ids = this.ids, tag?: string) {
    return this.change(
      (s) => {
        const index = indexTree(s.rootTopic)
        for (const k of ids) {
          const t = index.get(k)?.node
          if (t) fn(t)
        }
      },
      { tag },
    )
  }
  add = (
    kind: 'child' | 'sibling' | 'before' | 'parent' | 'detached' | 'callout' = 'child',
    at?: Point,
    text?: string,
  ) => {
    const tid = this.node.id
    const topic = newTopic(
      text ??
        (kind === 'detached'
          ? '自由主题'
          : kind === 'callout'
            ? '标注'
            : this.node === this.sheet.rootTopic
              ? '分支主题'
              : '子主题'),
    )
    const done = this.change(
      (sheet) => {
        const node = indexTree(sheet.rootTopic).get(tid)?.node!
        switch (kind) {
          case 'child':
            insert(node, [topic])
            break
          case 'sibling':
          case 'before':
            addSibling(sheet.rootTopic, tid, topic, kind === 'before')
            break
          case 'parent':
            return wrapTopics(sheet, this.ids, topic)
          case 'detached': {
            const list = groupOf(sheet.rootTopic, 'detached')
            topic.position = at ?? { x: 0, y: 160 + list.length * 80 }
            list.push(topic)
            break
          }
          case 'callout':
            groupOf(node, 'callout').push(topic)
            break
        }
      },
      { ids: [topic.id], tag: 'add:' + topic.id },
    )
    if (!done) {
      if (kind === 'parent') this.notify('请选择同一分支内的非中心主题')
      return
    }
    if (kind === 'detached') this.patch({ focus: undefined })
    if (!text) this.startEdit(topic.id, undefined, true)
    else this.select([topic.id], true)
  }
  private setFolds(entries: [string, boolean][], reset = false) {
    const apply = (sheet: Sheet) => {
      const index = indexTree(sheet.rootTopic)
      for (const [key, folded] of entries) {
        const item = index.get(key)?.node
        if (!item) continue
        if (folded) item.branch = 'folded'
        else delete item.branch
      }
    }
    if (this.state.readonly) {
      for (const [key, folded] of entries) this.viewerFolds.set(key, folded)
      const doc = produce(this.state.doc, (draft) => {
        apply(draft.sheets.find((s) => s.id === this.state.sid)!)
      })
      this.patch({ doc, ...(reset ? { ids: [] } : {}) })
    } else this.change(apply, reset ? { fit: true, ids: [] } : {})
  }
  fold = (tid = this.node.id) => {
    const node = this.index.get(tid)?.node
    if (!node || !children(node).length) return
    this.select([tid])
    this.setFolds([[tid, node.branch !== 'folded']])
    this.reveal('show', undefined, tid)
  }
  collapseTo = (level: number) => {
    const entries: [string, boolean][] = []
    visit(this.sheet.rootTopic, ({ node, depth }) => {
      if (children(node).length || node.branch)
        entries.push([node.id, depth >= level && children(node).length > 0])
    })
    this.setFolds(entries, true)
    this.reveal()
  }
  delete = (keepChildren = false) => {
    const { ids, decor } = this.state
    if (decor) {
      this.change((s) => removeDecoration(s, decor))
      this.patch({ decor: undefined, panel: null, menu: undefined })
      return
    }
    if (!ids.length) return
    const candidates = ids.filter((i) => i !== this.sheet.rootTopic.id)
    if (!candidates.length) {
      this.notify('中心主题不能删除，可双击修改标题')
      return
    }
    const parent = this.index.get(candidates[0])?.parent?.id
    const next = parent ? [parent] : []
    if (
      this.change(
        (s) => {
          removeTopics(s, candidates, keepChildren)
        },
        { ids: next },
      )
    )
      this.select(next, true)
  }
  freeLayout = (enabled: boolean, reset = false) => {
    this.change(
      (sheet) => {
        sheet.topicPositioning = enabled ? 'free' : 'fixed'
        if (reset)
          visit(sheet.rootTopic, ({ node, group }) => {
            if (group === 'attached') delete node.position
          })
      },
      { fit: true },
    )
  }
  float = (places: Map<string, Point>) => {
    if (this.change((sheet) => floatTopics(sheet, places), { ids: [...places.keys()] })) {
      this.patch({ focus: undefined, menu: undefined })
      this.select([...places.keys()], true)
    }
  }
  move = (tids: string[], dest: string, how: 'before' | 'after' | 'child') => {
    if (this.change((s) => moveTopics(s, tids, dest, how), { ids: tids })) this.select(tids, true)
    else this.notify('无法移动到这个位置')
  }
  reorder = (dir: Parameters<typeof reorder>[2]) => {
    const tid = this.node.id
    if (this.change((s) => reorder(s, tid, dir))) this.reveal('show', undefined, tid)
  }
  copy = () => {
    this.clipboard = fragment(this.sheet, this.ids)
    this.clipboard.assets = referencedAssets(this.clipboard.nodes, this.state.doc.assets)
    return this.clipboard
  }
  paste = (data = this.clipboard, sibling = false) => {
    if (!data?.nodes.length) return
    const { nodes, links } = cloneFragment(data)
    const dest = this.node.id
    for (const n of nodes) delete n.position
    const ids = nodes.map((n) => n.id)
    if (
      this.change(
        (s, doc) => {
          if (data.assets) importResources(nodes, data.assets, doc.assets)
          const e = indexTree(s.rootTopic).get(dest)
          if (!e) return false
          if (sibling && e.parent && e.group === 'attached') insert(e.parent, nodes, e.index + 1)
          else insert(e.node, nodes)
          if (links.length) (s.relationships ??= []).push(...links)
        },
        { ids },
      )
    )
      this.select(ids, true)
  }
  duplicate = () => this.paste(fragment(this.sheet, this.ids), true)
  merge = (sources: Pick<Doc, 'assets' | 'sheets'>[], asSheets = true) => {
    if (!this.writable()) return
    const { sheets, assets } = planMerge(this.state.doc, sources, asSheets)
    if (!sheets.length) return
    const dest = this.node.id
    const ids = asSheets ? [] : sheets.map((s) => s.rootTopic.id)
    if (!asSheets) {
      const depth = (this.index.get(dest)?.depth ?? 0) + 1
      for (const s of sheets)
        visit(s.rootTopic, (entry) => {
          if (entry.depth + depth > 256) throw new Error('合并后的主题超过 256 层，请改为追加画布。')
        })
    }
    if (
      this.change(
        (s, doc) => {
          doc.assets = assets
          if (asSheets) doc.sheets.push(...sheets)
          else {
            const parent = indexTree(s.rootTopic).get(dest)!.node
            insert(
              parent,
              sheets.map((sheet) => sheet.rootTopic),
            )
            for (const sheet of sheets)
              if (sheet.relationships?.length) (s.relationships ??= []).push(...sheet.relationships)
          }
        },
        { ids, sid: asSheets ? sheets[0].id : this.state.sid, fit: true },
      )
    ) {
      this.patch({ modal: null, view: 'map', focus: undefined, panel: this.state.panel ? 'map' : null })
      this.notify('已合并 ' + sheets.length + ' 张画布，可撤销')
    }
  }
  setDesign = (settings: Partial<Design>) => {
    this.change(
      (s) => {
        s.zt = { ...s.zt, ...settings }
        if (Object.hasOwn(settings, 'theme') || Object.hasOwn(settings, 'background')) {
          if (s.style?.properties) delete s.style.properties['svg:fill']
        }
      },
      {
        fit: ['spacing', 'compact', 'theme', 'balance', 'showTasks'].some((k) => Object.hasOwn(settings, k)),
        tag: 'design:' + Object.keys(settings).join(','),
      },
    )
  }
  structure = (kind: Structure, tid = this.sheet.rootTopic.id) => {
    this.update(
      (t) => {
        t.structureClass = structures[kind][1]
      },
      [tid],
    )
    this.reveal()
  }
  copyFormat = () => {
    const topic = this.node
    const d = designOf(this.sheet)
    const path = pathTo(this.index, topic.id)
    const main = this.index.get(path[1]?.id)?.index ?? 0
    let look = lookFor(this.sheet.rootTopic, d, 0, 0)
    for (let i = 1; i < path.length; i++)
      look = lookFor(path[i], d, i, main, i > 1 ? look.line : undefined, this.index.get(path[i].id)?.group)
    const properties: Properties = {
      ...nativeStyle(look),
      'fo:font-style': look.italic ? 'italic' : 'normal',
      'fo:text-align': look.align,
      'fo:text-decoration':
        [look.underline ? 'underline' : '', look.strike ? 'line-through' : ''].filter(Boolean).join(' ') || 'none',
      'border-line-color': look.border,
      'svg:opacity': look.fill === 'none' ? '0' : '1',
    }
    this.brush = { properties, width: topic.customWidth }
    this.notify('已复制样式，请选择其他主题后粘贴样式。')
  }
  pasteFormat = () => {
    const brush = this.brush
    if (!brush) {
      this.notify('请先复制主题样式。')
      return
    }
    this.update((t) => {
      setStyle(t, { 'fo:font-family': undefined, ...brush.properties })
      if (brush.width != null) t.customWidth = brush.width
      else delete t.customWidth
    })
  }
  format = (patch: Record<string, string | undefined>, tag?: string) =>
    this.update((t) => setStyle(t, patch), this.ids, tag)
  marker = (value: string) => {
    const key = value.split('-')[0]
    const clear = this.node.markers?.some((m) => m.markerId === value)
    this.update((t) => setMarker(t, key, clear ? undefined : value))
  }
  setTask = (task: Partial<Task> | null, ids = this.ids) => {
    if (!task) {
      const removed = new Set(ids)
      this.change((sheet) => {
        visit(sheet.rootTopic, ({ node: t }) => {
          if (removed.has(t.id)) {
            if (t.zt) delete t.zt.task
            eraseExtension(t, ...providers)
            setMarker(t, 'task')
          } else pruneDependencies(t, (k) => !removed.has(k))
        })
      })
      return
    }
    this.update(
      (t) => {
        const p = clamp(task.progress ?? taskProgress(t) ?? 0, 0, 100)
        setMarker(t, 'task', taskMarkers[p === 100 ? 8 : Math.min(7, Math.round(p / 12.5))])
        t.zt ??= {}
        const next = { ...t.zt.task, ...task, progress: p }
        if (next.milestone) {
          const date = task.start ?? task.due ?? next.due ?? next.start
          if (date !== undefined) next.start = next.due = date
        }
        t.zt.task = next
      },
      ids,
      'task:' + ids.join(',') + Object.keys(task ?? {}).join(','),
    )
  }
  toggleTask = (tid = this.node.id) => {
    const node = this.index.get(tid)?.node
    if (!node) return
    const old = taskProgress(node)
    this.setTask({ progress: old == null || old === 100 ? 0 : 100 }, [tid])
  }
  relation = () => {
    if (!this.writable()) return
    if (this.state.linkFrom) {
      this.patch({ linkFrom: undefined })
      return
    }
    if (this.state.ids.length === 2) this.addRelation(this.ids[0], this.ids[1])
    else this.patch({ ids: [this.node.id], linkFrom: this.node.id, menu: undefined })
  }
  private addRelation(a: string, b: string) {
    const key = id()
    if (
      this.change(
        (s) => {
          ;(s.relationships ??= []).push({ id: key, class: 'relationship', title: '', end1Id: a, end2Id: b })
        },
        { ids: [] },
      )
    )
      this.selectDecoration(key)
  }
  selectDecoration = (key: string) =>
    this.patch({ ids: [], decor: key, linkFrom: undefined, panel: 'relation', menu: undefined })
  group = (kind: Annotation['class']) => {
    let ids = this.ids
    if (
      ids.length === 1 &&
      kind === 'boundary' &&
      (ids[0] === this.sheet.rootTopic.id || this.index.get(ids[0])?.group === 'detached')
    ) {
      const frame: Annotation = { id: id(), class: 'boundary', range: 'master', title: '外框' }
      if (
        this.update((n) => {
          ;(n.boundaries ??= []).push(frame)
        }, ids)
      )
        this.selectDecoration(frame.id)
      return
    }
    if (ids.length === 1 && ids[0] === this.sheet.rootTopic.id)
      ids = children(this.sheet.rootTopic).map((t) => t.id)
    let added: Annotation | undefined
    const done = this.change((s) => {
      added = addGroup(s, ids, kind, kind === 'summary' ? '概要' : '外框')
      return !!added
    })
    if (!done || !added) {
      this.notify('请选中同一层级的主题，可按住 Shift 连选')
      return
    }
    if (added.topicId) this.startEdit(added.topicId)
    else this.selectDecoration(added.id)
  }
  decorate = (title?: string, style?: Properties) => {
    const key = this.state.decor
    if (!key) return
    this.change(
      (s) => {
        const item = findDecoration(s, key)?.item
        if (!item) return
        if (title !== undefined) setTitle(item, title)
        if (style) setStyle(item, style)
      },
      { tag: 'decor:' + key },
    )
  }
  replaceText = (search: string, withText: string, all: boolean, matching?: Set<string>) => {
    if (!search || !this.writable()) return
    let changed = 0
    const id = this.node.id
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const reg = new RegExp(escaped, 'gi')
    this.change((_, doc) => {
      for (const sheet of doc.sheets)
        visit(sheet.rootTopic, ({ node }) => {
          if ((!all && node.id !== id) || (matching && !matching.has(node.id))) return
          const replace = () => {
            changed++
            return withText
          }
          setTitle(node, node.title.replace(reg, replace))
          setNote(node, noteOf(node).replace(reg, replace))
          if (node.labels) node.labels = node.labels.map((l) => l.replace(reg, replace))
        })
    })
    this.notify('已替换 ' + changed + ' 处')
  }
}
export const editor = new Editor()
export const useSession = () => useSyncExternalStore(editor.subscribe, editor.get)
