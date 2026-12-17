import { version } from '../../package.json'
import { noteRuns, plainRuns, titleRuns } from '../core/rich'
import {
  copy,
  groups,
  id,
  type Doc,
  type Sheet,
  type Topic,
  type Assets,
  type Properties,
  type TopicExtras,
  type Style,
  type Design,
} from '../core/model'
import { day, iso } from '../core/tasks'
import { checkBook, MAX_DEPTH, MAX_SHEETS, MAX_TITLE, MAX_TOPICS } from '../core/limits'
import { color, connectors, designOf, lookFor, nativeStyle } from '../core/design'
import { visit } from '../core/tree'
import { extension, TASK, readExtensions, writeExtensions, type GeneratedExtensions } from '../core/extensions'
import { applyEdits, equal, sameFiles, updateJson } from './preserve'
import { decode, pack, repack, unpack, utf8 } from './archive'
import { patchClassic } from './classic-update'
import { readClassic, writeClassic } from './classic'

export { MAX_TOPICS, MAX_DEPTH }
const internal = new Set([
  'content.json',
  'metadata.json',
  'manifest.json',
  'comments.xml',
  'content.xml',
  'styles.xml',
  'meta.xml',
  'META-INF/manifest.xml',
  'Thumbnails/thumbnail.png',
  'zhitu.json',
])
const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const jsonBytes = (value: unknown) => utf8(JSON.stringify(value))
function parse(data?: Uint8Array, label = '文件') {
  if (!data) return undefined
  try {
    return JSON.parse(decode(data)) as unknown
  } catch {
    throw new Error(label + ' 无法读取，可能已加密或损坏。')
  }
}
export const baseName = (file: string) =>
  file.replace(/\.(?:xmind|mm|md|markdown|opml|txt|json|xml|docx|xlsx|pptx|csv|tsv)$/i, '') || '未命名导图'
function cleanStyle(style: unknown, generate: () => string) {
  if (!record(style)) return undefined
  if (!record(style.properties)) style.properties = {}
  const properties = style.properties as Record<string, unknown>
  for (const [k, v] of Object.entries(properties))
    if (v == null || typeof v !== 'string') properties[k] = str(v) || String(v ?? '')
  if (!str(style.id)) style.id = generate()
  return style as Style
}
function cleanDesign(sheet: Sheet) {
  if (!record(sheet.zt)) {
    delete sheet.zt
    return
  }
  const d = sheet.zt
  for (const k of ['compact', 'balance', 'dots', 'rainbow', 'showTasks'] as const)
    if (typeof d[k] !== 'boolean') delete d[k]
  for (const k of ['theme', 'font'] as const) if (typeof d[k] !== 'string' || d[k].length > 160) delete d[k]
  for (const k of ['centerColor', 'background'] as const) if (!color(d[k], '')) delete d[k]
  for (const k of ['spacing', 'lineWidth'] as const) if (!Number.isFinite(d[k])) delete d[k]
  if (typeof d.line !== 'string' || !Object.hasOwn(connectors, d.line)) delete d.line
  if (Array.isArray(d.branchColors)) d.branchColors = d.branchColors.filter((v) => color(v, '')).slice(0, 24)
  else delete d.branchColors
}
function numericValue(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:pt|px)?$/i.test(value.trim())) {
    const n = parseFloat(value)
    if (Number.isFinite(n)) return n
  }
}
function validPoint(point: unknown, a = 'x', b = 'y') {
  if (!record(point)) return false
  const x = numericValue(point[a]),
    y = numericValue(point[b])
  if (x == null || y == null) return false
  point[a] = x
  point[b] = y
  return true
}
function validateExtra(t: Topic) {
  if (!record(t.zt)) {
    delete t.zt
    return
  }
  const e = t.zt
  if (typeof e.icon !== 'string') delete e.icon
  if (typeof e.imagePosition !== 'string' || !['left', 'right', 'bottom', 'top'].includes(e.imagePosition))
    delete e.imagePosition
  if (!record(e.idea) || typeof e.idea.author !== 'string') delete e.idea
  if (typeof e.attachmentName !== 'string') delete e.attachmentName
  if (typeof e.math !== 'string') delete e.math
  if (
    !record(e.audio) ||
    typeof e.audio.src !== 'string' ||
    !e.audio.src.startsWith('xap:') ||
    typeof e.audio.name !== 'string'
  )
    delete e.audio
  if (e.side !== 'left' && e.side !== 'right') delete e.side
  if (typeof e.numbering !== 'boolean') delete e.numbering
  if (!record(e.task)) delete e.task
  else {
    for (const k of ['owner', 'start', 'due'] as const) if (typeof e.task[k] !== 'string') delete e.task[k]
    for (const k of ['start', 'due'] as const) {
      const value = e.task[k]
      if (typeof value !== 'string' || !value) continue
      const n = day(value)
      if (n === undefined || iso(n) !== value) delete e.task[k]
    }
    if (!Number.isFinite(e.task.progress)) delete e.task.progress
    else e.task.progress = Math.max(0, Math.min(100, Number(e.task.progress)))
    if (typeof e.task.milestone !== 'boolean') delete e.task.milestone
    if (Array.isArray(e.task.dependsOn))
      e.task.dependsOn = [...new Set(e.task.dependsOn.filter((k) => typeof k === 'string' && k !== t.id))].slice(
        0,
        1000,
      )
    else delete e.task.dependsOn
  }
}
// Applied to newly parsed input only. The original metadata and unknown fields
// remain available, including rich titles, extensions and custom markers.
export function validateSheets(value: unknown, generate = id): Sheet[] {
  function fixStyle(t: { style?: Style }) {
    if (t.style != null) t.style = cleanStyle(t.style, generate)
  }
  if (!Array.isArray(value) || !value.length || value.length > MAX_SHEETS)
    throw new Error('没有找到可读取的工作表，或工作表多于 512 张。')
  const ids = new Set<string>()
  let count = 0
  function ensureId(v: { id: string }) {
    if (!str(v.id) || ids.has(v.id) || Object.hasOwn(Object.prototype, v.id) || v.id === 'prototype') {
      do {
        v.id = generate()
      } while (ids.has(v.id))
    }
    ids.add(v.id)
  }
  function check(t: Topic, depth: number) {
    if (!record(t)) throw new Error('文件包含无效的主题。')
    if (depth > MAX_DEPTH || ++count > MAX_TOPICS) throw new Error('导图超过 3 万个主题或 256 层，请先拆分。')
    ensureId(t)
    if (!t.title && Array.isArray(t.attributedTitle)) t.title = t.attributedTitle.map((r) => str(r?.text)).join('')
    t.title = str(t.title)
    if (t.title.length > MAX_TITLE) throw new Error('单个主题的文本过长，请将正文移入备注。')
    if (t.structureClass != null) t.structureClass = str(t.structureClass)
    if (t.href != null) t.href = str(t.href)
    if (t.labels != null)
      t.labels = Array.isArray(t.labels) ? t.labels.filter((l) => typeof l === 'string') : [str(t.labels)]
    if (Array.isArray(t.comments))
      for (const comment of t.comments) {
        if (record(comment) && typeof comment.content === 'string' && typeof comment.author === 'string')
          ensureId(comment as { id: string })
      }
    if (t.markers != null) t.markers = Array.isArray(t.markers) ? t.markers.filter((m) => str(m?.markerId)) : []
    if (!record(t.notes)) delete t.notes
    else if (!record(t.notes.plain)) delete t.notes.plain
    else if (typeof t.notes.plain.content !== 'string') t.notes.plain.content = ''
    if (t.notes && !t.notes.plain) {
      const text = plainRuns(noteRuns(t))
      if (text) t.notes.plain = { content: text + '\n' }
    }
    if (t.image && !str(t.image.src)) delete t.image
    if (t.image)
      for (const dim of ['width', 'height'] as const) {
        const value = numericValue(t.image[dim])
        if (value === undefined || value < 0) delete t.image[dim]
        else t.image[dim] = value
      }
    if (t.customWidth !== undefined) {
      const value = numericValue(t.customWidth)
      if (value != null && value > 0) t.customWidth = value
      else delete t.customWidth
    }
    if (t.numbering && !record(t.numbering)) delete t.numbering
    if (t.position && !validPoint(t.position)) delete t.position
    if (t.children && !record(t.children)) throw new Error('主题的子节点格式无效。')
    for (const group of groups) {
      const list = t.children?.[group]
      if (list == null) continue
      if (!Array.isArray(list)) throw new Error('主题列表格式无效。')
      list.forEach((n) => check(n, depth + 1))
    }
    for (const k of ['boundaries', 'summaries'] as const) {
      const list = t[k]
      if (list == null) continue
      if (!Array.isArray(list)) throw new Error('外框或概要格式无效。')
      for (const item of list) {
        if (!record(item)) throw new Error('外框或概要数据损坏。')
        ensureId(item)
        item.class = k === 'boundaries' ? 'boundary' : 'summary'
        if (item.title != null) item.title = str(item.title)
        if (item.range != null) item.range = str(item.range)
        fixStyle(item)
      }
    }
    fixStyle(t)
    validateExtra(t)
  }
  for (const [i, sheet] of (value as Sheet[]).entries()) {
    if (!record(sheet) || !record(sheet.rootTopic)) throw new Error('工作表中没有中心主题。')
    ensureId(sheet)
    sheet.title = str(sheet.title) || '画布 ' + (i + 1)
    fixStyle(sheet)
    cleanDesign(sheet)
    check(sheet.rootTopic, 0)
    if (sheet.relationships != null) {
      if (!Array.isArray(sheet.relationships)) throw new Error('联系线数据格式无效。')
      for (const r of sheet.relationships) {
        if (!record(r)) throw new Error('联系线数据损坏。')
        ensureId(r)
        r.class = 'relationship'
        if (r.title != null) r.title = str(r.title)
        if (!record(r.controlPoints)) delete r.controlPoints
        else
          for (const [key, p] of Object.entries(r.controlPoints))
            if (!validPoint(p) && !validPoint(p, 'angle', 'amount')) delete r.controlPoints[key]
        fixStyle(r)
      }
    }
  }
  return value as Sheet[]
}
interface Extra {
  version: 1
  sheets: Record<string, Partial<Design>>
  topics: Record<string, TopicExtras>
  applied: Record<string, Properties>
  generated?: GeneratedExtensions
  priorityPositions?: Record<string, number>
  classicTitles?: Record<string, unknown>
}
function unapply(v: Topic | Sheet, extra: Extra) {
  const applied = extra.applied?.[v.id]
  if (v.style?.properties && record(applied)) {
    const props = v.style.properties
    for (const [k, value] of Object.entries(applied)) if (props[k] === value) delete props[k]
    if (!Object.keys(props).length && Object.keys(v.style).every((k) => ['id', 'properties', 'type'].includes(k)))
      delete v.style
  }
}
function restore(sheets: Sheet[], extra: Extra) {
  if (extra?.version !== 1) return
  for (const s of sheets) {
    unapply(s, extra)
    const design = extra.sheets?.[s.id]
    if (record(design)) {
      s.zt = design
      cleanDesign(s)
    }
    visit(s.rootTopic, ({ node }) => {
      unapply(node, extra)
      // A native task already displays its priority badge. Restore the editor
      // marker at its former position only when the native value still exists.
      const pos = extra.priorityPositions?.[node.id]
      if (
        typeof pos === 'number' &&
        Number.isInteger(pos) &&
        pos >= 0 &&
        !node.markers?.some((m) => m.markerId.startsWith('priority-'))
      ) {
        const value = extension(node, TASK)?.content.priority
        if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 7)
          (node.markers ??= []).splice(pos, 0, { markerId: 'priority-' + value })
      }
      const spans = extra.classicTitles?.[node.id]
      if (Array.isArray(spans) && !node.attributedTitle && titleRuns(node.title, spans) === spans)
        node.attributedTitle = spans
      const options = extra.topics?.[node.id]
      if (record(options)) {
        node.zt = options
        validateExtra(node)
      }
    })
  }
}
function materialize(
  doc: Doc,
  files: Assets,
  classic = false,
  styleKeys = new Map<string, string>(),
  previous?: Extra,
) {
  const sheets = copy(doc.sheets)
  const extra: Extra = { version: 1, sheets: {}, topics: {}, applied: {} }
  function apply(v: Topic | Sheet, props: Properties) {
    const user = v.style?.properties ?? {}
    const generated = Object.fromEntries(Object.entries(props).filter(([k]) => !Object.hasOwn(user, k)))
    if (Object.keys(generated).length) {
      extra.applied[v.id] = generated
      const styleId = v.style?.id ?? styleKeys.get(v.id) ?? id()
      styleKeys.set(v.id, styleId)
      v.style = { id: styleId, ...v.style, properties: { ...generated, ...user } }
    }
  }
  for (const sheet of sheets) {
    const design = designOf(sheet)
    if (!classic) for (const rel of sheet.relationships ?? []) rel.controlPoints ??= {}
    const generate =
      !!sheet.zt &&
      ['theme', 'line', 'lineWidth', 'font', 'branchColors', 'centerColor', 'rainbow'].some(
        (key) => sheet.zt?.[key as keyof Design] != null,
      )
    if (sheet.zt) {
      extra.sheets[sheet.id] = sheet.zt
      if (generate || sheet.zt.background) apply(sheet, { 'svg:fill': design.colors.background })
      delete sheet.zt
    }
    const lines = new Map<string, string>()
    let main = 0
    if (!classic)
      visit(sheet.rootTopic, ({ node, parent, group }) => {
        writeExtensions(node, group === 'attached' ? parent : undefined, (extra.generated ??= Object.create(null)))
        const priority = extra.generated?.[node.id]?.[TASK]?.priority
        // Keep untouched legacy documents written with a separate marker.
        // Custom marker attributes must not be collapsed into a number.
        if (
          priority &&
          node.markers &&
          (!previous?.generated?.[node.id]?.[TASK] || previous.priorityPositions?.[node.id] != null)
        ) {
          const pos = node.markers.findIndex(
            (m) => m.markerId === 'priority-' + priority && Object.keys(m).length === 1,
          )
          if (pos >= 0) {
            ;(extra.priorityPositions ??= Object.create(null))[node.id] = pos
            node.markers.splice(pos, 1)
            if (!node.markers.length) delete node.markers
          }
        }
      })
    visit(sheet.rootTopic, ({ node, parent, depth, index, group }) => {
      if (
        classic &&
        Array.isArray(node.attributedTitle) &&
        titleRuns(node.title, node.attributedTitle) === node.attributedTitle
      ) {
        ;(extra.classicTitles ??= Object.create(null))[node.id] = node.attributedTitle
      }
      if (node.zt) {
        extra.topics[node.id] = node.zt
        delete node.zt
      }
      if (!generate) return
      if (depth === 1) main = index
      const look = lookFor(
        node,
        design,
        depth,
        main,
        parent && depth > 1 ? lines.get(parent.id) : undefined,
        group,
      )
      lines.set(node.id, look.line)
      apply(node, nativeStyle(look))
    })
  }
  if (extra.classicTitles || Object.keys(extra.sheets).length || Object.keys(extra.topics).length)
    files['zhitu.json'] = jsonBytes(extra)
  return { sheets, topics: extra.topics, extra }
}
function readPackage(files: Assets, filename: string): Doc {
  let implicit = 0
  const generatedId = () => 'fefefefefefefefefe' + (++implicit).toString(16).padStart(8, '0')
  const modern = !!files['content.json']
  if (!modern && !files['content.xml'])
    throw new Error('文件内没有 content.json 或 content.xml，请确认是未加密的 Xmind 导图。')
  const content = modern ? parse(files['content.json'], '导图内容') : readClassic(files, generatedId)
  const sheets = validateSheets(record(content) ? content.sheets : content, generatedId)
  const metadata = parse(files['metadata.json'], '元数据')
  const manifest = parse(files['manifest.json'], '资源清单')
  const extra = parse(files['zhitu.json'], '画布设置') as Extra | undefined
  if (extra) restore(sheets, extra)
  readExtensions(sheets, extra?.generated)
  const assets = Object.fromEntries(Object.entries(files).filter(([name]) => !internal.has(name)))
  return {
    name: baseName(filename),
    source: modern ? 'modern' : 'classic',
    sheets,
    assets,
    metadata: record(metadata) ? metadata : undefined,
    manifest: record(manifest) ? manifest : undefined,
  }
}
export function openOriginal(data: Uint8Array, filename: string) {
  const files = unpack(data)
  const doc = readPackage(files, filename)
  const preview = files['Thumbnails/thumbnail.png'] ?? files['Thumbnails/thumbnail.jpg'] ?? files['thumbnail.png']
  return { doc, preview }
}
export function readXmind(data: Uint8Array, filename: string): Doc {
  const doc = readPackage(unpack(data), filename)
  doc.original = new Uint8Array(data)
  return doc
}
export interface WriteOptions {
  classic?: boolean
  thumbnail?: Uint8Array
  active?: string
}

function retainManifest(files: Assets, old: Assets, doc: Doc) {
  const previous = doc.manifest?.['file-entries']
  const keys = Object.keys(files).filter((k) => k !== 'manifest.json')
  const table = new Map(Object.entries(record(previous) ? previous : {}))
  for (const k of Object.keys(old)) if (!Object.hasOwn(files, k) && k !== 'manifest.json') table.delete(k)
  for (const k of keys) if (!Object.hasOwn(old, k) && !table.has(k)) table.set(k, {})
  const updated = { ...doc.manifest, 'file-entries': Object.fromEntries(table) }
  if (!doc.manifest && !old['manifest.json'] && keys.every((k) => Object.hasOwn(old, k))) return
  files['manifest.json'] = updateJson(old['manifest.json'], updated)
}
function retainedSave(doc: Doc, opts: WriteOptions, classic: boolean, archive: Uint8Array) {
  const old = unpack(archive)
  const before = readPackage(old, doc.name)
  if ((before.source === 'classic') !== classic) throw new Error('原始文档的格式不一致，无法沿用原文件。')
  const sameContent = equal(before.sheets, doc.sheets)
  if (
    sameContent &&
    sameFiles(before.assets, doc.assets) &&
    equal(before.metadata, doc.metadata) &&
    equal(before.manifest, doc.manifest)
  ) {
    return new Uint8Array(archive)
  }
  const files: Assets = { ...old, ...doc.assets }
  for (const path of Object.keys(before.assets)) if (!Object.hasOwn(doc.assets, path)) delete files[path]
  const styleKeys = new Map<string, string>()
  const previous = parse(old['zhitu.json'], '画布设置') as Extra | undefined
  const initial = materialize(before, {}, classic, styleKeys, previous)
  const result = materialize(doc, {}, classic, styleKeys, previous)
  if (!equal(initial.extra, result.extra)) {
    const raw = previous ?? { version: 1, sheets: {}, topics: {}, applied: {} }
    const extra = applyEdits(raw, initial.extra, result.extra)
    files['zhitu.json'] = updateJson(old['zhitu.json'], extra)
  }
  if (!sameContent && opts.thumbnail) {
    const previewId = before.metadata?.activeSheetId ?? before.sheets[0].id
    const source = before.sheets.find((s) => s.id === previewId)
    const changed = doc.sheets.find((s) => s.id === previewId)
    if (!source || !changed || !equal(source, changed)) files['Thumbnails/thumbnail.png'] = opts.thumbnail
  }
  if (classic) {
    patchClassic(before.sheets, doc.sheets, initial.sheets, result.sheets, result.topics, old, files)
  } else {
    const source = parse(old['content.json'], '导图内容')
    const raw = record(source) ? source.sheets : source
    const sheets = applyEdits(raw, initial.sheets, result.sheets)
    files['content.json'] = updateJson(old['content.json'], record(source) ? { ...source, sheets } : sheets)
    const currentId = doc.metadata?.activeSheetId
    const missingActive = currentId != null && !doc.sheets.some((s) => s.id === currentId)
    if (!equal(doc.metadata, before.metadata) || missingActive) {
      files['metadata.json'] = updateJson(old['metadata.json'], {
        ...doc.metadata,
        ...(missingActive ? { activeSheetId: opts.active ?? doc.sheets[0].id } : {}),
      })
    }
    retainManifest(files, old, doc)
  }
  return repack(archive, old, files)
}

export function writeXmind(doc: Doc, opts: WriteOptions = {}) {
  checkBook(doc.sheets)
  const classic = opts.classic ?? doc.source === 'classic'
  if (doc.original && doc.source === (classic ? 'classic' : 'modern'))
    return retainedSave(doc, opts, classic, doc.original)
  const files: Assets = { ...doc.assets }
  const { sheets, topics } = materialize(doc, files, classic)
  if (opts.thumbnail) files['Thumbnails/thumbnail.png'] = opts.thumbnail
  if (classic) {
    writeClassic(sheets, files, topics)
  } else {
    files['content.json'] = jsonBytes(sheets)
    files['metadata.json'] = jsonBytes({
      creator: { name: '枝图', version },
      dataStructureVersion: '2',
      ...doc.metadata,
      activeSheetId: opts.active ?? doc.metadata?.activeSheetId ?? sheets[0].id,
    })
    const old = doc.manifest?.['file-entries']
    const entries = Object.fromEntries(
      Object.keys(files).map((k) => [k, record(old) && record(old[k]) ? old[k] : {}]),
    )
    files['manifest.json'] = jsonBytes({ ...doc.manifest, 'file-entries': entries })
  }
  return pack(files)
}
