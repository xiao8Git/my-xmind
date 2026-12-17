import {
  type Doc,
  type Sheet,
  type Topic,
  type Style,
  type Annotation,
  type Relationship,
  copy,
  comments,
  noteOf,
} from '../core/model'
import { titleRuns } from '../core/rich'
import { indexTree, type Entry } from '../core/tree'
import { rightNumber, extension, NUMBER, eraseExtension, assignExtension } from '../core/extensions'
import { equal, sameBytes } from './preserve'

type Item = Annotation | Relationship
export interface Difference {
  sid: string
  tid: string
  title: string
  before?: string
  reasons: string[]
  canLocate: boolean
}
const props = (style?: Style) =>
  style && Object.keys(style.properties ?? {}).length ? style.properties : undefined
function marks(items?: Item[]) {
  return (
    items?.map((item) => [
      item.id,
      item.class,
      props(item.style),
      item.title ?? '',
      item.attributedTitle,
      ...(item.class === 'relationship'
        ? [item.end1Id, item.end2Id, Object.keys(item.controlPoints ?? {}).length ? item.controlPoints : undefined]
        : [item.range, item.topicId]),
    ]) ?? []
  )
}
function shape(t: Topic) {
  return [
    props(t.style),
    t.structureClass,
    t.position,
    t.customWidth,
    t.branch,
    t.topicType,
    t.image && [t.image.src, t.image.width, t.image.height, t.image.align, t.image.placement, t.image.position],
    t.numbering,
    t.notesDisplay,
    t.zt?.side,
    t.zt?.icon,
    t.zt?.numbering,
    t.zt?.imagePosition,
    rightNumber(t),
    extension(t, NUMBER)?.content,
  ]
}
const styleOfSheet = (s: Sheet) => [s.theme, props(s.style), s.zt ?? {}, s.topicPositioning]
const textOf = (t: Topic) => [t.title, t.attributedTitle]
const data = (t: Topic) => [
  noteOf(t),
  t.notes?.realHTML,
  t.notes?.html,
  t.labels ?? [],
  t.markers ?? [],
  t.href,
  t.zt?.math,
  t.zt?.task,
  t.zt?.audio,
  comments(t),
]
function appearance(a: Topic, b: Topic, details: string[]) {
  if (!equal(shape(a), shape(b))) details.push('布局或样式')
  if (!equal(marks(a.boundaries), marks(b.boundaries)) || !equal(marks(a.summaries), marks(b.summaries)))
    details.push('外框或概要')
}
function location(e: Entry) {
  return [e.parent?.id, e.index, e.group]
}
function changes(a: Entry, b: Entry) {
  const reasons: string[] = []
  if (!equal(textOf(a.node), textOf(b.node))) reasons.push(a.node.title === b.node.title ? '文字格式' : '标题')
  if (!equal(location(a), location(b))) reasons.push('层级或顺序')
  appearance(a.node, b.node, reasons)
  if (!equal(data(a.node), data(b.node))) reasons.push('附加内容')
  if (!reasons.length && !equal(a.node.extensions, b.node.extensions)) reasons.push('扩展设置')
  return reasons
}
export function compareDocuments(original: Doc, current: Doc) {
  const diffs: Difference[] = []
  const before = new Map(original.sheets.map((s, i) => [s.id, { s, i }]))
  const after = new Map(current.sheets.map((s, i) => [s.id, { s, i }]))
  const oldNodes = new Map<string, Entry>()
  for (const s of original.sheets) for (const [key, e] of indexTree(s.rootTopic)) oldNodes.set(key, e)
  const known = new Set<string>()
  for (const [sid, { s: sheet, i }] of after) {
    const old = before.get(sid)
    const reasons: string[] = []
    if (!old) reasons.push('新增画布')
    else {
      if (sheet.title !== old.s.title) reasons.push('画布名称')
      if (i !== old.i) reasons.push('画布顺序')
      if (!equal(styleOfSheet(sheet), styleOfSheet(old.s))) reasons.push('画布布局或风格')
      if (!equal(marks(sheet.relationships), marks(old.s.relationships))) reasons.push('联系线')
    }
    if (reasons.length) diffs.push({ sid, tid: sheet.rootTopic.id, title: sheet.title, reasons, canLocate: true })
    for (const [tid, item] of indexTree(sheet.rootTopic)) {
      known.add(tid)
      const prev = oldNodes.get(tid)
      const reasons = prev ? changes(prev, item) : ['新增主题']
      if (reasons.length)
        diffs.push({
          sid,
          tid,
          title: item.node.title || '无标题',
          before: prev?.node.title,
          reasons,
          canLocate: true,
        })
    }
  }
  for (const [sid, { s }] of before) {
    if (!after.has(sid))
      diffs.push({ sid, tid: s.rootTopic.id, title: s.title, reasons: ['已删除画布'], canLocate: false })
    else
      for (const [tid, { node }] of indexTree(s.rootTopic))
        if (!known.has(tid))
          diffs.push({ sid, tid, title: node.title || '无标题', reasons: ['已删除主题'], canLocate: false })
  }
  const resources = Array.from(new Set([...Object.keys(original.assets), ...Object.keys(current.assets)])).filter(
    (k) => !sameBytes(original.assets[k], current.assets[k]),
  )
  return { diffs, resources }
}
// Same-format saves must preserve the source's editable geometry as well as
// the appearance of local edits. A change of generated style ID is harmless.
export function comparePresentation(source: Sheet, read: Sheet, rich = true) {
  if (!equal(styleOfSheet(source), styleOfSheet(read))) return '画布主题、背景或布局'
  if (!equal(marks(source.relationships), marks(read.relationships))) return '联系线的样式或控制点'
  const index = indexTree(read.rootTopic)
  for (const [key, { node: t }] of indexTree(source.rootTopic)) {
    const n = index.get(key)?.node
    if (!n) return '主题编号'
    const reasons: string[] = []
    appearance(t, n, reasons)
    if (
      (rich ||
        (Array.isArray(t.attributedTitle) && titleRuns(t.title, t.attributedTitle) === t.attributedTitle)) &&
      !equal(t.attributedTitle, n.attributedTitle)
    )
      reasons.push('局部文字样式')
    if (rich && (!equal(t.notes?.realHTML, n.notes?.realHTML) || !equal(t.notes?.html, n.notes?.html)))
      reasons.push('富文本备注')
    if (reasons.length) return '「' + (t.title || '无标题').slice(0, 40) + '」的' + reasons.join('、')
  }
}
// Restore presentation only. Never replace titles, attachments or branch lists.
export function restoreAppearance(target: Topic, original: Topic) {
  for (const key of [
    'style',
    'structureClass',
    'customWidth',
    'position',
    'topicType',
    'notesDisplay',
    'branch',
    'numbering',
  ] as const) {
    if (original[key] === undefined) delete target[key]
    else Object.assign(target, { [key]: copy(original[key]) })
  }
  for (const key of ['side', 'imagePosition', 'icon', 'numbering'] as const) {
    if (original.zt?.[key] !== undefined) Object.assign((target.zt ??= {}), { [key]: original.zt[key] })
    else if (target.zt) delete target.zt[key]
  }
  const numbering = extension(original, NUMBER)
  if (numbering) {
    eraseExtension(target, NUMBER)
    assignExtension(target, NUMBER, copy(numbering.content))
  } else if (extension(target, NUMBER)) eraseExtension(target, NUMBER)
  if (target.title === original.title) {
    if (original.attributedTitle) target.attributedTitle = copy(original.attributedTitle)
    else delete target.attributedTitle
  }
  if (target.image && original.image && target.image.src === original.image.src)
    target.image = copy(original.image)
  for (const key of ['boundaries', 'summaries'] as const)
    for (const item of target[key] ?? []) {
      const old = original[key]?.find((b) => b.id === item.id)
      if (old) {
        if (old.style) item.style = copy(old.style)
        else delete item.style
      }
    }
}
