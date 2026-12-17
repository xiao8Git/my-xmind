import { collectContext } from '../core/agent'
import { type Doc, type Structure, newDoc, newSheet, structures } from '../core/model'
import { visit } from '../core/tree'
import { checkedArchive, inspectBook } from '../io/compatibility'
import { parseProposal, prepare, proposalText, proposalTree } from '../io/proposals'
import { readXmind } from '../io/xmind'
import { validateCall, type Params } from './tools'
import { modernTaskCopy } from '../io/taskCompatibility'

export type AgentSource = { bytes: Uint8Array; revision: string }
export type OperationResult = { data: Params; archive?: Uint8Array }
const shorten = (s: string, n: number) =>
  s.length <= n ? s : s.slice(0, n - 1).replace(/[\ud800-\udbff]$/, '') + '…'
function overview(doc: Doc) {
  return doc.sheets.map((sheet) => {
    let count = 0
    visit(sheet.rootTopic, () => {
      count++
    })
    return {
      title: shorten(sheet.title, 120),
      topics: count,
      structure: sheet.rootTopic.structureClass,
      relations: sheet.relationships?.length ?? 0,
    }
  })
}
function readTopics(doc: Doc, args: Params) {
  const offset = Number(args.offset ?? 0),
    limit = Number(args.limit ?? 75)
  const { refs } = collectContext(doc, doc.sheets[0].id, [], 'book', !!args.details, false, false, true)
  const pages = new Map(doc.sheets.map((s, i) => [s.id, i + 1]))
  const topics = refs
    .slice(offset, offset + limit)
    .map(({ n, sid, level, parent, title, parts, note, details }) => ({
      n,
      sheet: pages.get(sid),
      level,
      parent,
      title: shorten(title, 800),
      ...(parts && title.length <= 800 ? { parts } : {}),
      ...(note ? { notes: shorten(note, 1500) } : {}),
      ...(details ? { details: shorten(details, 640) } : {}),
      ...(title.length > 800 || (note?.length ?? 0) > 1500 || (details?.length ?? 0) > 640
        ? { truncated: true }
        : {}),
    }))
  return {
    topics,
    total: refs.length,
    nextOffset: offset + topics.length < refs.length ? offset + topics.length : undefined,
  }
}
function assertEditShape(edits: Params[]) {
  const allowed: Record<string, string[]> = {
    rename: ['target', 'text', 'parts'],
    append: ['target', 'items', 'text'],
    map: ['text'],
    note: ['target', 'text'],
    link: ['target', 'to', 'text'],
    group: ['target', 'members', 'text'],
    order: ['target', 'members'],
    merge: ['target', 'members'],
    move: ['target', 'to'],
    task: ['target', 'fields', 'after'],
  }
  edits.forEach((entry, i) => {
    const name = String(entry.op)
    if (
      !Object.hasOwn(allowed, name) ||
      Object.keys(entry).some((k) => k !== 'op' && !allowed[name].includes(k)) ||
      (name === 'append' && !!entry.items === !!entry.text) ||
      (name === 'rename' && entry.parts && (entry.parts as string[]).join('') !== entry.text) ||
      (name === 'merge' && (entry.members as unknown[] | undefined)?.includes(entry.target))
    )
      throw new Error('第 ' + (i + 1) + ' 项编辑数据与操作不相符。')
  })
}
export function runTool(name: string, args: Params, source?: AgentSource, readOnly = false): OperationResult {
  const tool = validateCall(name, args, readOnly)
  if (tool === 'list') throw new Error('文件列表由本机目录提供。')
  let doc: Doc
  let active: string
  let summary = ''
  let changeList = ''
  const warnings: string[] = []
  let classic = args.format === 'classic'
  let changes = 0
  if (tool === 'create') {
    const tree = proposalTree(String(args.markdown), 'map', '新导图')
    const sheet = newSheet(shorten(tree.root.title, 40) || '新导图')
    tree.root.structureClass = structures[(args.structure ?? 'mind') as Structure][1]
    sheet.rootTopic = tree.root
    sheet.zt = { theme: String(args.theme ?? 'aurora') }
    doc = newDoc(sheet.title, sheet)
    active = sheet.id
    summary = '新建 ' + tree.count + ' 个主题'
  } else {
    if (!source) throw new Error('请提供待处理的导图。')
    if (args.revision && args.revision !== source.revision)
      throw new Error('文件版本已变化，请重新读取主题编号与 revision。')
    doc = readXmind(source.bytes, String(args.file))
    const meta = { file: args.file, revision: source.revision, format: doc.source, sheets: overview(doc) }
    if (tool === 'read') return { data: { ...meta, ...readTopics(doc, args) } }
    active = doc.sheets[0].id
    if (tool === 'check') {
      const inspection = inspectBook(doc)
      const verified = checkedArchive(doc, doc.source === 'classic', active)
      return {
        data: {
          ...meta,
          totals: inspection.totals,
          issueCount: inspection.issueCount,
          alternateTasks: inspection.taskVariants,
          issues: inspection.issues.slice(0, 40).map((i) => ({
            sheet: shorten(i.sheet, 80),
            title: shorten(i.title, 200),
            detail: shorten(i.detail, 240),
          })),
          extras: inspection.extras,
          identical: verified.identical,
          verifiedResources: verified.count,
          warnings: verified.warnings,
        },
      }
    }
    if (tool === 'edit') {
      const edits = args.edits as Params[]
      assertEditShape(edits)
      const context = collectContext(doc, active, [], 'book', false, true)
      const proposal = parseProposal(JSON.stringify({ edits }), 'chat', context, doc)
      // In the UI the user can review or deselect individual suggestions. A
      // tool call is atomic: an invalid or skipped entry rejects the batch.
      if (proposal.changes.length !== edits.length)
        throw new Error(
          '部分更新无法应用或没有改变。' + proposal.warnings.join(' ') + '请检查编号及字段，未写入文件。',
        )
      for (const [i, entry] of edits.entries()) {
        if (entry.parts && !proposal.changes[i].parts)
          throw new Error('第 ' + (i + 1) + ' 项的 parts 必须与源标题片段一一对应。')
      }
      warnings.push(...proposal.warnings)
      changeList = shorten(proposalText(proposal), 8000)
      const target = proposal.changes.find((c) => c.target)?.target
      const sheet = doc.sheets.find((s) => s.id === target?.sid) ?? doc.sheets[0]
      const dest = { sid: sheet.id, tid: sheet.rootTopic.id, title: sheet.rootTopic.title }
      const result = prepare(doc, dest, 'chat', proposal, 'changes', {
        theme: 'aurora',
        structure: 'mind',
        asCopy: !!args.asCopy,
      })
      classic = doc.source === 'classic'
      changes = edits.length
      doc = result.doc
      active = result.sid
      summary = proposal.copyOnly || args.asCopy ? '在独立画布中应用修改，保留原画布。' : '应用所选主题修改。'
    } else {
      summary = classic ? '转换为 XMind 8。' : '转换为新版 Xmind。'
      if (args.normalizeTasks) {
        if (classic) throw new Error('任务字段适配仅供新版 Xmind 格式使用。')
        const copy = modernTaskCopy(doc)
        doc = copy.doc
        summary += '适配 ' + copy.count + ' 项任务。'
        if (copy.count) warnings.push('任务日期与进度已适配，任务卡片宽度可能变化。')
      }
    }
  }
  const out = checkedArchive(doc, classic, active)
  const sourceFormat = doc.source
  const format = classic ? 'classic' : 'modern'
  const converting = sourceFormat !== 'new' && format !== sourceFormat
  warnings.push(...out.warnings)
  if (converting) warnings.push('版本转换可能影响专有扩展、富文本和排版。请在接收方应用中确认。')
  const dest = {
    summary,
    ...(changeList ? { changeList } : {}),
    changes,
    format,
    sheets: overview(doc),
    verifiedResources: out.count,
    bytes: out.bytes.length,
    warnings,
  }
  return args.output
    ? { data: dest, archive: out.bytes }
    : { data: { ...dest, preview: true, ...(tool === 'create' ? readTopics(doc, { limit: 30 }) : {}) } }
}
