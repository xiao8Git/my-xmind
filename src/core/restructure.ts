import type { Reference } from './agent'
import { type Sheet, type Topic, noteOf } from './model'
import { MAX_DEPTH } from './limits'
import { children, indexTree, type Entry, pathTo, rangeOf, rangeString, remapTopicLinks, visit } from './tree'
import { appendedNotes } from './rich'
import { wouldCycle } from './schedule'

export const rearrangement = {
  move: '移动分支',
  order: '同级排序',
  merge: '合并重复项',
} as const
export type Rearrangement = keyof typeof rearrangement
export function structural(op: unknown): op is Rearrangement {
  return typeof op === 'string' && Object.hasOwn(rearrangement, op)
}
type Change = { target?: Reference; to?: Reference; members?: Reference[] }
const violation = (message: string): never => {
  throw new Error(message)
}
const dataConflict = '主题有不同的附件、任务或扩展数据，无法完整合并。'
const invalid = '主题不存在或位置有冲突。'
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)
const rangeError = '会拆分原有外框或概要。'
function editable(e: Entry | undefined) {
  return e?.group === 'attached' || e?.group === 'root'
}
// Xmind stores ranges as contiguous sibling indices. Work out every new
// range before changing any node, so a failed request is always atomic.
function editPlan(parent: Topic, next: Topic[], map: ReadonlyMap<string, string> = new Map()) {
  const old = children(parent)
  const positions = new Map(next.map((v, i) => [v.id, i]))
  const updates: Array<() => void> = []
  for (const item of [...(parent.boundaries ?? []), ...(parent.summaries ?? [])]) {
    if (item.range === 'master') continue
    const [a, b] = rangeOf(item.range, old.length)
    const shifted = new Set<number>()
    for (const t of old.slice(a, b + 1)) {
      const n = positions.get(map.get(t.id) ?? t.id)
      if (n === undefined) return violation(rangeError)
      shifted.add(n)
    }
    const left = Math.min(...shifted),
      right = Math.max(...shifted)
    if (!shifted.size || right - left + 1 !== shifted.size) return violation(rangeError)
    const [olderL, olderR] = rangeOf(item.range, next.length)
    if (left !== olderL || right !== olderR)
      updates.push(() => {
        item.range = rangeString(left, right)
      })
  }
  return () => {
    ;(parent.children ??= {}).attached = next
    for (const apply of updates) apply()
  }
}
function checkDepth(tree: Topic, depth: number) {
  visit(tree, ({ depth: offset }) => {
    if (depth + offset > MAX_DEPTH) violation('移动后会超过最大层数。')
  })
}
function order(parent: Topic, entries: Entry[]) {
  if (entries.length < 2 || entries.some((e) => e.group !== 'attached' || e.parent !== parent))
    return violation('排序需要至少两个同级子主题。')
  const set = new Set(entries.map((e) => e.node.id))
  const old = children(parent)
  let at = 0
  const next = old.map((t) => (set.has(t.id) ? entries[at++].node : t))
  if (next.every((t, i) => t === old[i])) return false
  editPlan(parent, next)()
  return true
}
function move(from: Entry, dest: Entry, index: Map<string, Entry>) {
  if (!from.parent || from.group !== 'attached' || !editable(dest)) return violation('只能移动普通子主题。')
  if (from.parent === dest.node) return false
  if (pathTo(index, dest.node.id).includes(from.node)) return violation('不能把主题移入自身分支。')
  checkDepth(from.node, dest.depth + 1)
  const remove = editPlan(
    from.parent,
    children(from.parent).filter((t) => t !== from.node),
  )
  const add = editPlan(dest.node, children(dest.node).concat(from.node))
  remove()
  add()
  // These are relative to the old parent. Keep dimensions, styling,
  // manual positions below the moved root, and all relationship controls.
  delete from.node.position
  if (from.node.zt) delete from.node.zt.side
  if (!children(from.parent).length) delete from.parent.branch
  delete dest.node.branch
  return true
}
const displayKeys = new Set([
  'id',
  'class',
  'title',
  'attributedTitle',
  'titleUnedited',
  'style',
  'position',
  'customWidth',
  'branch',
  'children',
  'notes',
  'zt',
  'comments',
  'labels',
  'markers',
  'timestamp',
  'modifiedTime',
  'creationTime',
])
function plainOnly(notes: Topic['notes']) {
  return !!notes?.plain && Object.keys(notes).length === 1 && Object.keys(notes.plain).length === 1
}
// Keep the selected primary's title and appearance. Combine compatible
// content into it, rejecting rather than overwriting conflicting data.
function combine(primary: Topic, extra: Topic): Topic {
  const out: Topic = { ...primary }
  if (
    extra.boundaries?.length ||
    extra.summaries?.length ||
    Object.entries(extra.children ?? {}).some(([key, value]) => key !== 'attached' && value?.length)
  )
    return violation('重复项含外框、概要或特殊子主题。')
  for (const [key, value] of Object.entries(extra)) {
    if (displayKeys.has(key)) continue
    if (key === '__proto__' || (Object.hasOwn(primary, key) && !same(primary[key], value)))
      return violation(dataConflict)
    out[key] = value
  }
  if (extra.zt) {
    out.zt = { ...primary.zt }
    for (const [key, value] of Object.entries(extra.zt)) {
      if (key === 'side') continue
      if (key === '__proto__' || (Object.hasOwn(out.zt, key) && !same(Reflect.get(out.zt, key), value)))
        return violation(dataConflict)
      Reflect.set(out.zt, key, value)
    }
  }
  if (extra.notes && !same(primary.notes, extra.notes)) {
    if (!primary.notes) out.notes = extra.notes
    else if (plainOnly(extra.notes)) out.notes = appendedNotes(primary.notes, noteOf(extra))
    else if (plainOnly(primary.notes)) out.notes = appendedNotes(extra.notes, noteOf(primary))
    else return violation('两项均有不同的富文本备注，已保留原项。')
  }
  if (extra.comments) {
    if (!Array.isArray(extra.comments) || (primary.comments && !Array.isArray(primary.comments)))
      return violation(dataConflict)
    out.comments = [...(Array.isArray(primary.comments) ? primary.comments : []), ...extra.comments]
  }
  if (extra.labels) out.labels = [...new Set([...(primary.labels ?? []), ...extra.labels])]
  if (extra.markers) {
    out.markers = [...(primary.markers ?? [])]
    for (const marker of extra.markers) {
      if (out.markers.some((m) => same(m, marker))) continue
      const exclusive = /^(task-|priority-)/.exec(marker.markerId)?.[1]
      if (
        out.markers.some((m) => m.markerId === marker.markerId || (exclusive && m.markerId.startsWith(exclusive)))
      )
        return violation('任务进度或优先级不同。')
      out.markers.push(marker)
    }
  }
  return out
}
function merge(sheet: Sheet, target: Entry, extras: Entry[], index: Map<string, Entry>) {
  if (target.group !== 'attached' || !extras.length || extras.some((e) => e.group !== 'attached'))
    return violation('合并需要两个或更多普通主题。')
  const ids = [target.node.id, ...extras.map((e) => e.node.id)]
  const covered = new Set(ids)
  for (const tid of ids) {
    if (
      pathTo(index, tid)
        .slice(0, -1)
        .some((t) => covered.has(t.id))
    )
      return violation('不能合并上级与下级主题。')
  }
  if (sheet.relationships?.some((r) => covered.has(r.end1Id) && covered.has(r.end2Id)))
    return violation('合并会把现有联系连向自身。')
  for (const tid of ids) {
    const entry = index.get(tid)!
    if (entry.node.href?.startsWith('xmind:#') && covered.has(entry.node.href.slice(7)))
      return violation('合并会丢失主题跳转。')
    const dependencies = entry.node.zt?.task?.dependsOn ?? []
    if (dependencies.some((dep) => ids.some((id) => wouldCycle(index, id, dep))))
      return violation('合并会产生任务循环。')
  }
  const toPrimary = new Map(extras.map((e) => [e.node.id, target.node.id]))
  const plans: Array<() => void> = []
  for (const parent of new Set(extras.map((e) => e.parent!))) {
    plans.push(
      editPlan(
        parent,
        children(parent).filter((t) => !toPrimary.has(t.id)),
        toPrimary,
      ),
    )
  }
  let result = target.node
  const added: Topic[] = []
  for (const e of extras) {
    result = combine(result, e.node)
    for (const child of children(e.node)) {
      checkDepth(child, target.depth + 1)
      added.push(child)
    }
  }
  if (added.length) plans.push(editPlan(target.node, children(target.node).concat(added)))
  for (const [key, value] of Object.entries(result)) {
    if (key !== '__proto__' && !Object.is(target.node[key], value)) target.node[key] = value
  }
  for (const apply of plans) apply()
  if (added.length) delete target.node.branch
  for (const { parent } of extras) if (parent && !children(parent).length) delete parent.branch
  for (const rel of sheet.relationships ?? []) {
    rel.end1Id = toPrimary.get(rel.end1Id) ?? rel.end1Id
    rel.end2Id = toPrimary.get(rel.end2Id) ?? rel.end2Id
  }
  visit(sheet.rootTopic, ({ node }) => {
    remapTopicLinks(node, toPrimary, true)
  })
  return true
}
export function rearrange(sheet: Sheet, op: Rearrangement, change: Change) {
  const index = indexTree(sheet.rootTopic)
  const find = (r: Reference | undefined) => {
    const e = r?.sid === sheet.id && index.get(r.tid)
    if (!e) return violation(invalid)
    return e
  }
  const target = find(change.target)
  if (!editable(target)) return violation('外框、概要和自由主题请手动调整。')
  if (op === 'move') return move(target, find(change.to), index)
  const list = (change.members ?? []).map(find)
  if (new Set([target, ...list]).size !== list.length + 1) return violation('重复引用了同一主题。')
  if (op === 'order') return order(target.node, list)
  return merge(sheet, target, list, index)
}
const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .trim()
    .replace(/\s+/gu, ' ')
    .replace(/(\p{Script=Han}) (?=\p{Script=Han})/gu, '$1')
    .toLowerCase()
export function duplicateSuggestions(refs: Reference[], sheet: Sheet) {
  const index = indexTree(sheet.rootTopic)
  const byName = new Map<string, Reference[]>()
  for (const ref of refs) {
    const e = index.get(ref.tid)
    if (e?.group !== 'attached' || !e.parent) continue
    const name = normalize(ref.title)
    if (!name || /^(?:子主题|分支主题|新主题|未命名主题|main topic|subtopic)\s*\d*$/i.test(name)) continue
    const key = JSON.stringify([e.parent.id, name])
    if (!byName.has(key)) byName.set(key, [])
    byName.get(key)!.push(ref)
  }
  const edits = [...byName.values()]
    .filter((v) => v.length >= 2)
    .map(([primary, ...others]) => ({
      op: 'merge',
      target: primary.n,
      members: others.map((r) => r.n),
    }))
  return JSON.stringify({
    answer: edits.length ? '按同级标题查重，忽略全半角、大小写和多余空格。' : '同一级中没有找到重复标题。',
    edits,
  })
}
