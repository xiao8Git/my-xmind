import { linkChapters } from '../core/captions'
import { providers, AUDIO, MATH, eraseExtension } from '../core/extensions'
import { referencedAssets } from '../core/combine'
import { produce } from 'immer'
import {
  type Doc,
  type Sheet,
  type Topic,
  type Structure,
  copy,
  newDoc,
  newSheet,
  newTopic,
  setTitle,
  noteOf,
  setNote,
  id,
  structures,
} from '../core/model'
import { readTaskEdit, describeTask, updateTask, type TaskEdit, type TaskField } from '../core/taskEdit'
import { rearrange, structural, rearrangement } from '../core/restructure'
import {
  remapTopicLinks,
  cloneSheets,
  children,
  indexTree,
  insert,
  rangeOf,
  visit,
  wrapTopics,
} from '../core/tree'
import {
  reviewMilestones,
  assignTasks,
  checkTaskSelection,
  readTaskDrafts,
  type TaskDraft,
} from '../core/taskDraft'
import { type AgentMode, type Context, type Reference, titleMode, treeMode, changesMode } from '../core/agent'
import { checkBook } from '../core/limits'
import type { VisionInput } from './vision'
import { fromBase64 } from './assets'
import { readScript, scriptTree } from '../core/manuscript'
import { fromLines, markdown } from './text'
import { collectIdeas, pinIdeas, inbox } from '../core/ideas'
import { templates } from '../core/templates'
import { layout } from '../view/layout'
import { pathsAfterChanges, setRoutes } from '../view/relations'
import { applySketch } from '../core/sketchMap'
import type { Mark } from '../core/sketch'
import { titleRuns, compactRuns, appendedNotes } from '../core/rich'

export const operations = {
  ...rearrangement,
  rename: '修改标题',
  note: '追加备注',
  task: '更新任务',
  append: '添加分支',
  group: '归为一组',
  link: '添加联系',
  map: '新建画布',
}
export type Operation = keyof typeof operations
export type ProposalEdit = {
  op: Operation
  target?: Reference
  text: string
  parts?: string[]
  task?: TaskEdit
  omitFields?: TaskField[]
  members?: Reference[]
  excluded?: number[]
  to?: Reference
}
export interface Proposal {
  kind: 'text' | 'tree' | 'changes'
  answer: string
  changes: ProposalEdit[]
  warnings: string[]
  copyOnly?: boolean
}
export interface Prepared {
  doc: Doc
  sid: string
  ids: string[]
  message: string
  autoPaths?: number
}
export type ApplyAs = 'changes' | 'note' | 'children' | 'siblings' | 'sheet' | 'cards'
export type Destination = { sid: string; tid: string; title: string }
export type InsertOptions = {
  structure: Structure
  theme: string
  keepMaterial?: string
  omit?: number[]
  cover?: VisionInput
  template?: number
  sketch?: Mark[]
  tasks?: TaskDraft[]
  omitDetails?: boolean
  omitMedia?: boolean
  asCopy?: boolean
  avoidOverlaps?: boolean
  videoURL?: string
}

export function jsonReply(raw: string): unknown {
  const cleaned = raw.trim().replace(/^\x60{3}(?:json)?\s*|\x60{3}$/gi, '')
  const first = cleaned.search(/[\[{]/)
  const last = Math.max(cleaned.lastIndexOf('}'), cleaned.lastIndexOf(']'))
  if (first !== -1 && last > first) {
    try {
      return JSON.parse(cleaned.slice(first, last + 1))
    } catch {
      /* handle incomplete answers below */
    }
  }
  throw new Error('模型没有返回完整的修改清单。原图未变动，请重新生成或一次处理更少的主题。')
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function numberKey(n: unknown) {
  if (typeof n === 'string' && /^\[?\d{1,5}\]?$/.test(n)) n = Number(n.replace(/[[\]]/g, ''))
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : undefined
}
const printable = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim()
export function proposalTree(answer: string, mode: AgentMode, title: string, tasks?: TaskDraft[]) {
  const source = printable(answer)
    .replace(/^(\s*)[•·]\s*/gm, '$1- ')
    .replace(/^(\s*)\[( |x|X)\]\s+/gm, '$1- [$2] ')
  if (!source) throw new Error('预览没有内容。')
  if (/^(?:无待办|没有待办|暂无待办)[。.]?$/.test(source)) throw new Error('这份材料中没有明确的待办。')
  const { root, list } =
    mode === 'speech' ? scriptTree(readScript(source, title)) : fromLines(source, title || '内容提要')
  let count = 0
  visit(root, ({ node, depth }) => {
    if (++count > 1000 || depth > 32) throw new Error('建议一次插入不超过 1000 个主题、32 层。')
    if (node.title.length > 4000) throw new Error('单个主题内容过长，请将长段落分成要点。')
    // Never allow an arbitrary hyperlink or attachment from a model to become active.
    delete node.href
  })
  const fields = mode === 'tasks' || mode === 'plan' ? (tasks ?? readTaskDrafts(root, mode === 'plan')) : undefined
  if (fields) assignTasks(root, fields)
  const rooted =
    list.length === 1 &&
    children(root).length > 0 &&
    (mode === 'speech' || /^#\s/.test(source) || root.title === title)
  const nodes = rooted ? children(root) : list
  if (!list.length || !nodes.length) throw new Error('未识别到可插入的主题，请修改预览。')
  const mapRoot =
    list.length === 1 && !rooted && !/^#\s/.test(source) && mode !== 'map'
      ? newTopic(title || '新画布', { children: { attached: list } })
      : root
  return { root: mapRoot, nodes, count, fields }
}
// Tidy only a newly generated answer. Never reapply the template to text the
// user has edited, or put branches back after they are unchecked in review.
export function fitTemplate(proposal: Proposal, index: number): Proposal {
  const template = templates[index]
  if (!template?.branches.length || proposal.kind !== 'tree') return proposal
  const { root } = proposalTree(proposal.answer, 'map', template.name)
  const incoming = children(root)
  const titles = template.branches.map(([title]) => title)
  if (incoming.length === titles.length && incoming.every((n, i) => n.title === titles[i])) return proposal
  const key = (s: string) =>
    s
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s\p{P}*]/gu, '')
  const slots = new Map<string, Topic>()
  const extras: string[] = []
  const warnings = [...proposal.warnings]
  const swot = ['strengths?', 'weakness(?:es)?', 'opportunit(?:y|ies)', 'threats?']
  for (const node of incoming) {
    const [heading, ...rest] = node.title.split(/[:：]/)
    const name = key(heading)
    const slot = titles.find((title, i) => {
      if (key(title) === name) return true
      if (template.name !== 'SWOT 分析') return false
      const [label, letter] = title.toLowerCase().split(' ')
      const suffix = '(?:' + letter + '|' + swot[i] + ')'
      return new RegExp('^(?:' + label + suffix + '?|' + suffix + '(?:' + label + ')?)$').test(name)
    })
    if (!slot) {
      extras.push(markdown({ rootTopic: node }).trim().replace(/^# /, '• '))
      continue
    }
    const extraTitle = rest.join('：').trim()
    if (extraTitle) insert(node, [newTopic(extraTitle)], 0)
    const previous = slots.get(slot)
    if (previous) {
      insert(previous, children(node))
      if (noteOf(node)) appendNote(previous, noteOf(node))
    } else {
      setTitle(node, slot)
      slots.set(slot, node)
    }
  }
  if (extras.length) {
    appendNote(root, '模板外的建议\n' + extras.join('\n'))
    warnings.push(extras.length + ' 个额外分支已保留在中心主题备注中。')
  }
  const missing = titles.filter((t) => !slots.has(t))
  if (missing.length) warnings.push('模型未提供「' + missing.join('」「') + '」，已标为待确认。')
  root.children = {
    attached: titles.map(
      (name) => slots.get(name) ?? newTopic(name, { children: { attached: [newTopic('待确认')] } }),
    ),
  }
  return { ...proposal, warnings, answer: markdown({ rootTopic: root }).trim() }
}
function safeGroup(parent: Topic, members: Reference[]) {
  const keys = new Set(members.map((m) => m.tid))
  const list = children(parent)
  if (
    keys.size < 2 ||
    keys.size !== members.length ||
    list.filter((c) => keys.has(c.id)).length !== members.length
  )
    return false
  // Grouping only a subset of an existing boundary/summary across its edge
  // would silently change membership. Exclude that suggestion.
  for (const part of [...(parent.summaries ?? []), ...(parent.boundaries ?? [])]) {
    if (part.range === 'master') continue
    const [a, b] = rangeOf(part.range, list.length)
    const matching = list.slice(a, b + 1).filter((c) => keys.has(c.id)).length
    if (matching > 0 && matching < keys.size) return false
  }
  return true
}
export function parseProposal(raw: string, mode: AgentMode, context: Context, doc: Doc): Proposal {
  const plain: Proposal = {
    kind: treeMode(mode) ? 'tree' : 'text',
    answer: printable(raw),
    changes: [],
    warnings: [],
  }
  if (mode === 'tasks' || mode === 'plan') {
    const { answer, conflicts } = reviewMilestones(plain.answer)
    if (conflicts.length) {
      plain.answer = answer
      plain.warnings.push(
        '「' +
          conflicts.slice(0, 2).join('」「') +
          '」' +
          (conflicts.length > 2 ? '等 ' + conflicts.length + ' 项' : '') +
          '被标为跨天里程碑，已保留起止日期并按普通任务预览。可在任务页调整。',
      )
    }
  }
  if (!changesMode(mode)) return plain
  let data: unknown
  try {
    data = jsonReply(raw)
  } catch (err) {
    if (mode === 'chat' && !/^\s*[\[{]/.test(raw) && !/"edits"\s*:/.test(raw)) return plain
    throw err
  }
  if (mode === 'chat' && Array.isArray(data) && data.every((v) => typeof v === 'number')) return plain
  const titles = titleMode(mode)
  const reply = isRecord(data) ? data : {}
  const entries = Array.isArray(data) ? data : titles ? reply.titles : reply.edits
  const answer = typeof reply.answer === 'string' ? printable(reply.answer) : ''
  if (!Array.isArray(entries)) {
    if (mode === 'chat' && answer) return { ...plain, answer }
    throw new Error('模型未按约定格式返回建议。请重新生成。')
  }
  if (entries.length > 1000) throw new Error('一次修改不得超过 1000 项，请选择较小范围。')
  const refs = new Map(context.refs.map((r) => [r.n, r]))
  const refFor = (v: unknown) => refs.get(numberKey(v) ?? 0)
  const changes: ProposalEdit[] = []
  const renamed = new Set<number>()
  const grouped = new Set<number>()
  const links = new Set<string>()
  const scratch = new Map<string, Sheet>()
  const taskIndices = new Map<string, ReturnType<typeof indexTree>>()
  const merged = new Set<number>()
  const updated = new Set<number>()
  const structuralWarnings = new Set<string>()
  let skipped = 0
  let remapped = 0
  const bySheet = new Map(doc.sheets.map((s) => [s.id, s]))
  const indices = new Map<string, ReturnType<typeof indexTree>>()
  for (const rawEntry of entries) {
    const entry = isRecord(rawEntry) ? rawEntry : {}
    const target = refFor(titles ? entry.n : entry.target)
    const op = titles ? 'rename' : entry.op
    const parts =
      op === 'rename' &&
      target?.parts?.length &&
      Array.isArray(entry.parts) &&
      entry.parts.length === target.parts.length &&
      entry.parts.every((n) => typeof n === 'string' && n.length > 0 && n.length <= 2000)
        ? (entry.parts as string[])
        : undefined
    let text = typeof entry.text === 'string' ? printable(entry.text) : parts ? printable(parts.join('')) : ''
    if (op === 'append' && Array.isArray(entry.items)) {
      const items = entry.items
      if (
        !items.length ||
        items.length > 500 ||
        !items.every((item) => typeof item === 'string' && printable(item) && item.length <= 2000)
      ) {
        skipped++
        continue
      }
      text = items.map((item: string) => '- ' + printable(item).replace(/[\r\n]+/g, ' ')).join('\n')
    }
    if (
      (!text && !structural(op) && op !== 'task') ||
      (op === 'task' && mode !== 'update' && mode !== 'chat') ||
      (mode === 'update' && op !== 'task') ||
      (mode === 'merge' && op !== 'merge') ||
      (structural(op) && mode !== 'chat' && mode !== 'merge') ||
      ((op === 'rename' || op === 'group' || op === 'link') && text.length > 2000) ||
      (mode === 'organize' && op !== 'group') ||
      (mode === 'relate' && op !== 'link')
    ) {
      skipped++
      continue
    }
    if (op === 'map' && mode === 'chat') {
      changes.push({ op, text })
      continue
    }
    if (!target) {
      skipped++
      continue
    }
    const sheet = bySheet.get(target.sid)
    if (!sheet) {
      skipped++
      continue
    }
    if (op === 'task') {
      if (updated.has(target.n)) {
        skipped++
        continue
      }
      const rawAfter = entry.after === undefined ? [] : entry.after
      if (!Array.isArray(rawAfter) || rawAfter.length > 40) {
        skipped++
        continue
      }
      const members = rawAfter.map(refFor).filter((r): r is Reference => !!r && r.sid === target.sid)
      if (members.length !== rawAfter.length || new Set(members).size !== members.length) {
        skipped++
        continue
      }
      try {
        // Some chat models put relative dates beside fields. Accept that
        // spelling without silently discarding the shift or overriding a value.
        let fields: unknown = entry.fields ?? {}
        for (const key of ['shiftDays', 'shiftDue'] as const) {
          if (!Object.hasOwn(entry, key)) continue
          if (!isRecord(fields) || (Object.hasOwn(fields, key) && fields[key] !== entry[key]))
            throw new Error('日期调整有冲突，请核对天数。')
          fields = { ...fields, [key]: entry[key] }
        }
        const task = readTaskEdit(fields)
        if (!scratch.has(target.sid)) scratch.set(target.sid, copy(sheet))
        if (!taskIndices.has(target.sid))
          taskIndices.set(target.sid, indexTree(scratch.get(target.sid)!.rootTopic))
        const index = taskIndices.get(target.sid)!
        const current = index.get(target.tid)?.node
        if (!current) throw new Error('主题已被合并。')
        if (
          updateTask(
            current,
            task,
            index,
            members.map((r) => r.tid),
          )
        ) {
          changes.push({ op, target, task, text: '', ...(members.length ? { members } : {}) })
          updated.add(target.n)
        }
      } catch (err) {
        if (!(err instanceof Error)) throw err
        if (structuralWarnings.size < 3)
          structuralWarnings.add('已跳过「' + target.title.slice(0, 20) + '」。' + err.message)
        else skipped++
      }
    } else if (structural(op)) {
      const to = op === 'move' ? refFor(entry.to) : undefined
      const rawMembers = op !== 'move' && Array.isArray(entry.members) ? entry.members : []
      const members = rawMembers.map(refFor).filter((r): r is Reference => !!r)
      if (members.length !== rawMembers.length || (op === 'move' && !to)) {
        skipped++
        continue
      }
      if (op === 'merge') {
        const primary = members.findIndex((r) => r.n === target.n)
        if (primary >= 0) members.splice(primary, 1)
        if ([target, ...members].some((r) => merged.has(r.n))) {
          skipped++
          continue
        }
      }
      const change: ProposalEdit = { op, target, text: '', ...(to ? { to } : { members }) }
      if (!scratch.has(target.sid)) scratch.set(target.sid, copy(sheet))
      try {
        if (rearrange(scratch.get(target.sid)!, op, change)) {
          taskIndices.delete(target.sid)
          changes.push(change)
          if (op === 'merge') for (const r of [target, ...members]) merged.add(r.n)
        }
      } catch (error) {
        if (!(error instanceof Error)) throw error
        if (structuralWarnings.size < 3)
          structuralWarnings.add(
            '跳过「' + target.title.slice(0, 20) + '」的' + operations[op] + '建议。' + error.message,
          )
      }
    } else if (op === 'rename') {
      if (renamed.has(target.n)) {
        skipped++
        continue
      }
      renamed.add(target.n)
      if (target.title !== text) {
        if (parts && parts.join('') === text) changes.push({ op, target, text, parts })
        else {
          if (target.parts) remapped++
          changes.push({ op, target, text })
        }
      }
    } else if (op === 'append' || op === 'note') {
      changes.push({ op, target, text })
    } else if (op === 'group' && Array.isArray(entry.members)) {
      const members = entry.members.map(refFor).filter((r): r is Reference => !!r)
      if (!indices.has(sheet.id)) indices.set(sheet.id, indexTree(sheet.rootTopic))
      const parent = indices.get(sheet.id)!.get(target.tid)?.node
      if (
        !parent ||
        members.length !== entry.members.length ||
        members.some((r) => grouped.has(r.n) || r.sid !== target.sid || r.parent !== target.n) ||
        !safeGroup(parent, members)
      ) {
        skipped++
        continue
      }
      members.forEach((r) => grouped.add(r.n))
      changes.push({ op, target, text, members })
    } else if (op === 'link') {
      const to = refFor(entry.to)
      if (!to || to.sid !== target.sid || to.n === target.n || to.parent === target.n || target.parent === to.n) {
        skipped++
        continue
      }
      const key = [to.n, target.n].sort().join(',')
      if (
        links.has(key) ||
        sheet.relationships?.some(
          (r) =>
            (r.end1Id === to.tid && r.end2Id === target.tid) || (r.end2Id === to.tid && r.end1Id === target.tid),
        )
      ) {
        skipped++
        continue
      }
      links.add(key)
      changes.push({ op, target, text, to })
    } else skipped++
  }
  const warnings: string[] = [...structuralWarnings]
  if (remapped) warnings.push('有 ' + remapped + ' 个标题的局部格式按文字位置匹配，请在导图预览中核对。')
  if (skipped) warnings.push('已跳过 ' + skipped + ' 项无效、重复、超出范围或会拆分现有外框的建议。')
  if (titles && renamed.size < context.refs.length)
    warnings.push('有 ' + (context.refs.length - renamed.size) + ' 个标题未返回，保留原文。')
  if (!changes.length) {
    if (titles && !renamed.size) throw new Error('没有匹配到原图的标题编号。请重试，原图未被修改。')
    return {
      ...plain,
      kind: 'text',
      answer: answer || (titles ? '这些标题无需修改。' : '没有可应用的修改建议。'),
      warnings,
    }
  }
  return {
    kind: 'changes',
    changes,
    answer,
    warnings,
    ...(changes.some((c) => structural(c.op)) ? { copyOnly: true } : {}),
  }
}
function appendNote(t: Topic, text: string) {
  t.notes = appendedNotes(t.notes, text)
}
function addSheet(doc: Doc, root: Topic, options: InsertOptions) {
  const sheet = newSheet(root.title.slice(0, 26) || '新画布')
  sheet.rootTopic = { ...root, structureClass: structures[options.structure][1] }
  sheet.zt = { theme: options.theme }
  const template = options.template ? templates[options.template] : undefined
  if (template) {
    for (const branch of children(sheet.rootTopic)) {
      const found = template.branches.find(([title]) => title === branch.title)
      if (found) (branch.zt ??= {}).icon = found[1]
    }
  }
  if (options.sketch) applySketch(sheet, options.sketch)
  if (options.keepMaterial?.trim()) appendNote(sheet.rootTopic, options.keepMaterial.trim())
  if (options.cover) {
    const { url, width, height } = options.cover
    const key = 'resources/' + id() + '.jpg'
    const scale = Math.min(1, 242 / width, 154 / height)
    doc.assets[key] = fromBase64(url.slice(url.indexOf(',') + 1))
    sheet.rootTopic.image = {
      src: 'xap:' + key,
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
    }
  }
  doc.sheets.push(sheet)
  return sheet.id
}
function clearCopy(sheet: Sheet, options: InsertOptions) {
  visit(sheet.rootTopic, ({ node }) => {
    if (options.omitDetails) {
      delete node.notes
      delete node.labels
      delete node.comments
      if (node.zt) {
        delete node.zt.task
        delete node.zt.idea
      }
      if (node.markers) {
        node.markers = node.markers.filter((m) => !/^(?:task|priority)-/.test(m.markerId))
        if (!node.markers.length) delete node.markers
      }
      eraseExtension(node, ...providers)
    }
    if (options.omitMedia) {
      delete node.href
      delete node.image
      if (node.zt) {
        delete node.zt.audio
        delete node.zt.math
        delete node.zt.imagePosition
        delete node.zt.attachmentName
      }
      eraseExtension(node, AUDIO, MATH, MATH.toLowerCase())
    }
    if (node.zt && !Object.keys(node.zt).length) delete node.zt
  })
}
// Only the chosen generated sheet and assets referenced by it travel in the
// new document. There is no original archive, selection, or source metadata.
export function standalonePreview(next: Prepared) {
  const source = next.doc.sheets.find((s) => s.id === next.sid)
  if (!source) throw new Error('请先选择要导出的画布。')
  const sheet = copy(source)
  const keys = new Set(indexTree(sheet.rootTopic).keys())
  keys.add(sheet.id)
  visit(sheet.rootTopic, ({ node }) => {
    if (node.href?.startsWith('xmind:#') && !keys.has(node.href.slice(7))) delete node.href
    const task = node.zt?.task
    if (task?.dependsOn) {
      task.dependsOn = task.dependsOn.filter((id) => keys.has(id))
      if (!task.dependsOn.length) delete task.dependsOn
    }
  })
  const doc = newDoc(sheet.title || 'AI 导图', sheet)
  doc.assets = referencedAssets(sheet, next.doc.assets)
  return doc
}
export function prepare(
  base: Doc,
  dest: Destination,
  mode: AgentMode,
  proposal: Proposal,
  as: ApplyAs,
  options: InsertOptions,
): Prepared {
  let sid = dest.sid
  let ids = [dest.tid]
  let message = ''
  let autoPaths = 0
  const doc = produce(base, (draft) => {
    const sheet = draft.sheets.find((s) => s.id === dest.sid)
    const entry = sheet && indexTree(sheet.rootTopic).get(dest.tid)
    if (!sheet || !entry) throw new Error('插入位置已经改变，请重新生成。')
    if (as === 'changes') {
      const { changes } = proposal
      if (!changes.length) throw new Error('请至少选择一项修改。')
      const table = new Map<string, { sheet: Sheet; index: ReturnType<typeof indexTree> }>()
      const duplicate =
        mode === 'adapt' ||
        mode === 'merge' ||
        options.asCopy ||
        proposal.copyOnly ||
        changes.some((c) => structural(c.op))
      if (mode === 'adapt' && changes.some((c) => c.op !== 'rename' || c.target?.sid !== dest.sid))
        throw new Error('套用原图只可填写当前画布中的标题。')
      // Apply content updates before moving branches. Validate again against
      // the actual selection (the user can omit or change individual edits).
      const edits = [
        ...changes.filter((c) => c.op !== 'group' && !structural(c.op)),
        ...changes.filter((c) => structural(c.op)),
        ...changes.filter((c) => c.op === 'group'),
      ]
      for (const change of edits) {
        const { op, target, members, to } = change
        const text = printable(change.text)
        if (!text && !structural(op) && op !== 'task') throw new Error('修改内容不能为空。')
        if (op === 'map') {
          sid = addSheet(draft, proposalTree(text, 'map', '新导图').root, options)
          ids = []
          continue
        }
        if (!target) throw new Error('修改缺少目标主题。')
        if (!table.has(target.sid)) {
          const s = draft.sheets.find((s) => s.id === target.sid)
          if (!s) throw new Error('画布已变化，请重新生成。')
          const view = duplicate ? copy(s) : s
          table.set(target.sid, { sheet: view, index: indexTree(view.rootTopic) })
        }
        const row = table.get(target.sid)!
        const t = row.index.get(target.tid)?.node
        if (!t) throw new Error('目标主题已变化，请重新生成。')
        if (structural(op)) {
          if (!rearrange(row.sheet, op, change)) throw new Error('结构无需调整，请取消该项建议。')
          row.index = indexTree(row.sheet.rootTopic)
        } else if (op === 'task') {
          if (members?.some((m) => m.sid !== target.sid)) throw new Error('前置任务需要在同一张画布内。')
          if (
            !updateTask(
              t,
              change.task ?? {},
              row.index,
              members?.map((r) => r.tid),
            )
          )
            throw new Error('「' + t.title.slice(0, 22) + '」任务信息未变，请调整字段或取消这项修改。')
        } else if (op === 'rename') {
          const parts = change.parts
          const runs = parts && parts.join('') === text ? titleRuns(t.title, t.attributedTitle) : undefined
          setTitle(t, text)
          if (parts && runs && parts.length === runs.length)
            t.attributedTitle = compactRuns(runs.map((r, i) => ({ ...r, text: parts[i] })))
        } else if (op === 'note') appendNote(t, text)
        else if (op === 'append') insert(t, proposalTree(text, 'ideas', t.title).nodes)
        else if (op === 'link' && to) {
          if (!row.index.has(to.tid)) throw new Error('联系的目标主题不存在。')
          ;(row.sheet.relationships ??= []).push({
            id: id(),
            class: 'relationship',
            end1Id: t.id,
            end2Id: to.tid,
            title: text,
            controlPoints: {},
          })
        } else if (op === 'group' && members) {
          const group = newTopic(text)
          const first = children(t).find((child) => members.some((m) => child.id === m.tid))
          if (first?.zt?.side) group.zt = { side: first.zt.side }
          if (
            !safeGroup(t, members) ||
            !wrapTopics(
              row.sheet,
              members.map((m) => m.tid),
              group,
            )
          )
            throw new Error('无法安全分组，请取消该项或重新选择。')
        }
      }
      if (duplicate && table.size) {
        const originals = [...table.keys()]
        // Other copied sheets may point at a duplicate which disappeared.
        // Resolve those jumps before cloneSheets generates the new IDs.
        if (table.size > 1) {
          const redirects = new Map<string, string>()
          for (const change of changes)
            if (change.op === 'merge')
              for (const r of change.members ?? []) redirects.set(r.tid, change.target!.tid)
          if (redirects.size)
            for (const row of table.values())
              visit(row.sheet.rootTopic, ({ node }) => remapTopicLinks(node, redirects, true))
        }
        for (const [sheetId, row] of table) {
          const num = row.sheet.relationships?.length ?? 0
          if (!num || num * row.index.size > 150000) continue
          const touched = new Set<string>()
          for (const change of changes) {
            if (change.target?.sid !== sheetId || !structural(change.op)) continue
            touched.add(change.target.tid)
            if (change.to) touched.add(change.to.tid)
            if (change.op === 'order') for (const member of change.members ?? []) touched.add(member.tid)
          }
          if (!touched.size) continue
          const paths = pathsAfterChanges(layout(row.sheet), touched)
          autoPaths += paths.size
          if (options.avoidOverlaps !== false) setRoutes(row.sheet, paths)
        }
        const results = cloneSheets([...table.values()].map((row) => row.sheet))
        for (const result of results) {
          if (mode === 'adapt' && (options.omitDetails || options.omitMedia)) clearCopy(result, options)
          const root = result.rootTopic.title
          if (mode === 'adapt' && root && root !== sheet.rootTopic.title) result.title = root.slice(0, 40)
          else result.title += mode === 'adapt' ? ' 副本' : ' · 已整理'
        }
        draft.sheets.push(...results)
        sid = results[Math.max(0, originals.indexOf(dest.sid))].id
        ids = []
        message =
          mode === 'adapt'
            ? '已套用原图，新画布填写了 ' + changes.length + ' 个标题'
            : '已在副本中应用 ' + changes.length + ' 项修改，原画布保留'
      } else message = '已应用 ' + changes.length + ' 项修改'
    } else if (as === 'note') {
      if (!proposal.answer.trim()) throw new Error('请先填写备注内容。')
      appendNote(entry.node, proposal.answer.trim())
      message = '已追加到「' + dest.title.slice(0, 28) + '」的备注'
    } else {
      const { root, nodes: all, fields } = proposalTree(proposal.answer, mode, dest.title, options.tasks)
      if (options.videoURL && mode === 'map') linkChapters(root, options.videoURL)
      const nodes = all.filter((_, i) => !options.omit?.includes(i))
      if (!nodes.length) throw new Error('请至少保留一个分支。')
      if (fields) checkTaskSelection(nodes)
      if (as === 'cards') {
        if (mode !== 'ideas') throw new Error('请先选择拓展分支。')
        const cards = collectIdeas(
          nodes.map((n) => n.title.replace(/\s+/g, ' ').trim()).join('\n'),
          'AI',
          inbox(sheet).length,
        )
        if (cards.length !== nodes.length) throw new Error('有空白便签，请检查生成内容。')
        for (const [i, n] of nodes.entries()) {
          const details: string[] = []
          visit(n, ({ node, depth }) => {
            if (depth) details.push('  '.repeat(depth - 1) + '- ' + node.title)
            if (noteOf(node)) details.push(noteOf(node))
          })
          if (details.length) setNote(cards[i], details.join('\n'))
        }
        const bounds = layout(sheet).bounds
        pinIdeas(sheet, cards, Math.round(bounds.x + bounds.w + 195), Math.round(bounds.y + 50))
        ids = cards.map((n) => n.id)
        message = '已添加 ' + cards.length + ' 张头脑风暴便签'
      } else if (as === 'sheet') {
        if (root.children?.attached === all) root.children.attached = nodes
        sid = addSheet(draft, root, options)
        ids = []
        if (fields) draft.sheets.at(-1)!.zt!.showTasks = true
        message = '已生成新画布'
      } else {
        if (as === 'siblings') {
          if (entry.group !== 'attached' || !entry.parent) throw new Error('请选择非中心的普通主题。')
          for (const node of nodes) if (entry.node.zt?.side) (node.zt ??= {}).side = entry.node.zt.side
          insert(entry.parent, nodes, entry.index + 1)
        } else insert(entry.node, nodes)
        ids = nodes.map((n) => n.id)
        message = '已插入 ' + nodes.length + ' 个' + (as === 'siblings' ? '同级' : '子') + '分支'
      }
    }
  })
  if (doc === base) throw new Error('所选内容与导图一致。')
  checkBook(doc.sheets)
  return { doc, sid, ids, message, ...(autoPaths ? { autoPaths } : {}) }
}
export function reviewedChanges(changes: ProposalEdit[], skip: number[]) {
  const ignored = new Set(skip)
  return changes.flatMap((change, i) => {
    if (ignored.has(i)) return []
    if (change.op === 'task') {
      const omitted = new Set<string>(change.omitFields)
      const task = Object.fromEntries(
        Object.entries(change.task ?? {}).filter(([key]) => !omitted.has(key)),
      ) as TaskEdit
      const members = change.members?.filter((r) => !change.excluded?.includes(r.n))
      return Object.keys(task).length || members?.length ? [{ ...change, task, members }] : []
    }
    if (change.op !== 'merge' || !change.excluded?.length) return [change]
    const excluded = new Set(change.excluded)
    return [{ ...change, members: change.members?.filter((m) => !excluded.has(m.n)) }]
  })
}
export function proposalText(proposal: Proposal) {
  const lines = proposal.changes.map((c) => {
    const members = c.members?.map((m) => m.title)
    if (c.op === 'task')
      return [
        '更新「' + c.target?.title + '」',
        describeTask(c.task ?? {}),
        members?.length ? '新增前置 ' + members.join('、') : '',
      ]
        .filter(Boolean)
        .join(' · ')
    if (c.op === 'merge') return '将「' + members?.join('」「') + '」并入「' + c.target?.title + '」'
    if (c.op === 'order') return '「' + c.target?.title + '」下的新顺序为 ' + members?.join(' → ')
    if (c.op === 'move') return '将「' + c.target?.title + '」移到「' + c.to?.title + '」下'
    return [operations[c.op], c.target?.title, c.to?.title, members?.join('、'), c.text]
      .filter(Boolean)
      .join(' → ')
  })
  return [proposal.answer, ...lines].filter(Boolean).join('\n')
}
