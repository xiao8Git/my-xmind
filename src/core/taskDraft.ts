import {
  type Topic,
  type Sheet,
  newSheet,
  newTopic,
  setTitle,
  setMarker,
  taskMarkers,
  taskProgress,
} from './model'
import { visit, children } from './tree'
import { day, iso, taskRows } from './tasks'
import { scheduleByDependencies } from './schedule'
import { enrichTask } from './assistant'

export type TaskDraft = {
  title: string
  stage: string
  owner: string
  start: string
  due: string
  progress: number
  priority: number
  milestone: boolean
  before: number[]
}
const dateOK = (value: string) => {
  if (!value) return true
  const n = day(value)
  return n !== undefined && iso(n) === value
}
const datePattern = String.raw`(\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}[日号]?)`
const range = new RegExp(
  String.raw`(?:[（(\[【]\s*)?(?:(截止(?:日期)?|日期|时间|due)\s*[:：]?\s*)?` +
    datePattern +
    String.raw`(?:\s*(?:~|～|至|到|[—–→]|->|-|to)\s*` +
    datePattern +
    String.raw`)?\s*[）)\]】]?\s*[.。;；]?\s*$`,
  'i',
)
function dateOnly(value: string | undefined) {
  if (!value) return ''
  const [y, m, d] = value.split(/[^\d]/)
  return y + '-' + m.padStart(2, '0') + '-' + d.padStart(2, '0')
}
const ref = /\[\s*T(\d{1,4})\s*\]/i
const prereq = /\[\s*(?:前置|依赖|after|depends(?:\s+on)?)\s*[:：]\s*([^\]]+)\]/i
const priority = /\[(?:P|优先级[:：]?\s*)(\d+)\]/i
const progress = /\[(?:进度[:：]?\s*)?(\d{1,3})[%％]\]/
const assigned = /\[(?:负责人|owner)[:：]\s*([^\]]{1,64})\]/i
const startTag = /\[(?:开始|start)[:：]\s*(\d{4}-\d\d-\d\d)\]/i
const milestone = /\[(?:里程碑|milestone)\]/i
function readTask(node: Topic, stage: string, index: number, planned: boolean) {
  const raw = node.title
  const key = raw.match(ref)?.[1] ?? String(index + 1)
  const prev = raw.match(prereq)?.[1]?.trim()
  const before =
    prev && !/^(?:无|没有|none|-|n\/a)$/i.test(prev)
      ? prev.split(/[\s,，、;；]+/).map((v) => v.replace(/^T/i, ''))
      : []
  if (before.length > 40 || before.some((p) => !/^[1-9]\d{0,3}$/.test(p)))
    throw new Error('请用 [前置:T1,T2] 标注前置任务。')
  const p = Number(raw.match(priority)?.[1] ?? 0)
  const amount = Number(raw.match(progress)?.[1] ?? taskProgress(node) ?? 0)
  const single = milestone.test(raw)
  const base = raw
    .replace(assigned, '')
    .replace(startTag, '')
    .replace(prereq, '')
    .replace(ref, '')
    .replace(priority, '')
    .replace(progress, '')
    .replace(milestone, '')
    .trim()
  const owner = base.match(/(?:^|\s+)@([\p{L}\p{M}\d_.-]{1,48})(?=\s|$)/u)
  const title = owner ? base.replace(owner[0], ' ').trim() : base
  const dates = title.match(range)
  const name = dates ? title.slice(0, dates.index).trim() : title
  const taskNode = newTopic(title)
  enrichTask(taskNode)
  const task = taskNode.zt!.task!
  const due = dateOnly(dates?.[3] ?? dates?.[2]) || task.due || ''
  const deadline = dates?.[1] && /^(?:截止|due)/i.test(dates[1])
  const oneDay = single || (planned && !!dates && !deadline)
  const start = raw.match(startTag)?.[1] ?? (dates?.[3] ? dateOnly(dates[2]) : oneDay ? due : '')
  return {
    key,
    before,
    task: {
      title: name,
      stage,
      owner: raw.match(assigned)?.[1].trim() ?? owner?.[1] ?? task.owner ?? '',
      start,
      due,
      progress: amount,
      priority: p,
      milestone: single,
      before: [] as number[],
    },
  }
}
// Only repair drafts received from a model. User edits still go through strict
// validation, including the single-day constraint for milestones.
export function reviewMilestones(text: string) {
  const conflicts: string[] = []
  const answer = text
    .split('\n')
    .map((line) => {
      if (!milestone.test(line)) return line
      try {
        const { task } = readTask(
          newTopic(line.replace(/^\s*(?:[-+*•·]|\d+[.)])?\s*(?:\[[xX ]\]\s*)?/, '')),
          '',
          0,
          true,
        )
        if (task.start && task.due && dateOK(task.start) && dateOK(task.due) && task.start < task.due) {
          conflicts.push(task.title.slice(0, 32))
          return line.replace(milestone, '').replace(/(\S) {2,}/g, '$1 ')
        }
      } catch {
        // Show malformed dates/dependencies as-is in the editable text preview.
      }
      return line
    })
    .join('\n')
  return { answer, conflicts }
}
const noteTitle =
  /^(?:备注|注释|说明|补充说明|项目背景|背景信息|附注|参考资料|补充信息|notes?|references?|background)(?:$|[:：])/i
// A model can return a final prose section despite the requested format. Keep
// that material on the map, but don't create tasks or renumber dependencies
// for unmarked text. Explicit checkboxes and [Tn] inside it are still actions.
function leaves(root: Topic) {
  const nodes: { node: Topic; parent?: Topic }[] = []
  const prose = new Set<string>()
  visit(root, ({ node, parent }) => {
    if (parent && (prose.has(parent.id) || noteTitle.test(node.title.trim()))) {
      prose.add(node.id)
      if (!node.zt?.task && taskProgress(node) === undefined && !ref.test(node.title)) return
    }
    if (!children(node).length) nodes.push({ node, parent })
  })
  return nodes
}
export function readTaskDrafts(root: Topic, planned = false): TaskDraft[] {
  const drafts = leaves(root).map(({ node, parent }, i) => readTask(node, parent?.title ?? '', i, planned))
  if (!drafts.length) throw new Error('只找到说明内容，未识别到任务。可在「编辑」中用 - [ ] 标明行动项。')
  const byKey = new Map<string, number>()
  for (const [i, { key }] of drafts.entries()) {
    if (byKey.has(key)) throw new Error('编号 T' + key + ' 重复，请在「编辑」中改成唯一编号。')
    byKey.set(key, i)
  }
  return drafts.map(({ task, before }) => ({
    ...task,
    before: [
      ...new Set(
        before.map((key) => {
          const index = byKey.get(key)
          if (index == null) throw new Error('找不到前置任务 T' + key + '，请检查编号。')
          return index
        }),
      ),
    ],
  }))
}
export function assignTasks(root: Topic, drafts: TaskDraft[]) {
  const rows = leaves(root)
  if (rows.length !== drafts.length) throw new Error('任务数量已变化，请重新核对。')
  for (const [i, field] of drafts.entries()) {
    const { node } = rows[i]
    const name = field.title.trim()
    if (!name || name.length > 4000) throw new Error('请检查第 ' + (i + 1) + ' 项任务名称。')
    if (!dateOK(field.start) || !dateOK(field.due) || (field.start && field.due && field.start > field.due))
      throw new Error('请检查「' + name.slice(0, 34) + '」的起止日期。')
    if (field.milestone && field.start && field.due && field.start !== field.due)
      throw new Error('「' + name.slice(0, 34) + '」是里程碑，请使用同一天。')
    if (!Number.isInteger(field.priority) || field.priority < 0 || field.priority > 7)
      throw new Error('优先级应为 P1 到 P7。')
    if (!Number.isInteger(field.progress) || field.progress < 0 || field.progress > 100)
      throw new Error('任务进度应在 0% 到 100% 之间。')
    const start = field.start || (field.milestone ? field.due : '')
    const due = field.due || (field.milestone ? field.start : '')
    const deps = [
      ...new Set(
        field.before.map((n) => {
          if (!Number.isInteger(n) || !rows[n] || n === i)
            throw new Error('请检查「' + name.slice(0, 34) + '」的前置任务。')
          return rows[n].node.id
        }),
      ),
    ]
    setTitle(node, name)
    setMarker(
      node,
      'task',
      taskMarkers[field.progress === 100 ? 8 : Math.min(7, Math.round(field.progress / 12.5))],
    )
    setMarker(node, 'priority', field.priority ? 'priority-' + field.priority : undefined)
    ;(node.zt ??= {}).task = {
      progress: field.progress,
      ...(field.owner.trim() ? { owner: field.owner.trim() } : {}),
      ...(start ? { start } : {}),
      ...(due ? { due } : {}),
      ...(field.milestone ? { milestone: true } : {}),
      ...(deps.length ? { dependsOn: deps } : {}),
    }
  }
  const sheet = { ...newSheet(), rootTopic: root }
  const tasks = taskRows(sheet, false)
  if (scheduleByDependencies(tasks).cycle) throw new Error('存在循环依赖，请检查前置任务。')
  return tasks
}
export function scheduleDrafts(drafts: TaskDraft[], workingDays: boolean) {
  const root = newTopic('计划', { children: { attached: drafts.map((d) => newTopic(d.title)) } })
  const rows = assignTasks(root, drafts)
  const updates = scheduleByDependencies(rows, workingDays)
  const byId = new Map(updates.changes.map((p) => [p.id, p]))
  return drafts.map((d, i) => {
    const change = byId.get(rows[i].node.id)
    return change ? { ...d, start: change.start, due: change.due } : d
  })
}
export function checkTaskSelection(nodes: Topic[]) {
  const selected = new Map<string, Topic>()
  nodes.forEach((root) => visit(root, ({ node }) => selected.set(node.id, node)))
  for (const t of selected.values()) {
    if (t.zt?.task?.dependsOn?.some((key) => !selected.has(key))) {
      throw new Error('「' + t.title.slice(0, 28) + '」的前置任务已取消勾选。请保留前置任务或在任务页移除该依赖。')
    }
  }
}
export function taskSheet(root: Topic, nodes: Topic[], sheetTitle = '工作计划'): Sheet {
  checkTaskSelection(nodes)
  const sheet = newSheet(sheetTitle)
  // Spreadsheet export keeps action rows and their stage headers. Notes and
  // reference branches remain in the editable diagram and its Markdown.
  function taskBranch(node: Topic): Topic[] {
    const branch = children(node)
    if (!branch.length) return node.zt?.task ? [node] : []
    const attached = branch.flatMap(taskBranch)
    return attached.length ? [{ ...node, children: { attached } }] : []
  }
  const start = root === nodes[0] && nodes.length === 1 ? root : { ...root, children: { attached: nodes } }
  const [filtered] = taskBranch(start)
  if (!filtered) throw new Error('所选分支中没有可导出的任务。')
  sheet.rootTopic = filtered
  return sheet
}
export function taskMarkdown(root: Topic, drafts: TaskDraft[]) {
  const lines: string[] = []
  const tasks = new Set(leaves(root).map((row) => row.node.id))
  let i = 0
  visit(root, ({ node, depth }) => {
    if (children(node).length || !tasks.has(node.id)) {
      lines.push(depth ? '  '.repeat(depth - 1) + '- ' + node.title : '# ' + node.title)
    } else {
      const field = drafts[i]
      const line = [
        field.progress === 100 ? '[x]' : '[ ]',
        '[T' + ++i + ']',
        field.title,
        field.priority ? '[P' + field.priority + ']' : '',
        field.progress && field.progress !== 100 ? '[' + field.progress + '%]' : '',
        field.milestone ? '[里程碑]' : '',
        field.before.length ? '[前置:' + field.before.map((n) => 'T' + (n + 1)).join(',') + ']' : '',
        field.owner
          ? /^[\p{L}\p{M}\d_.-]+$/u.test(field.owner)
            ? '@' + field.owner
            : '[负责人:' + field.owner + ']'
          : '',
        field.start && !field.due
          ? '[开始:' + field.start + ']'
          : field.due && !field.start
            ? '[截止:' + field.due + ']'
            : [field.start, field.due].filter(Boolean).join(' ~ '),
      ]
      lines.push('  '.repeat(Math.max(depth - 1, 0)) + '- ' + line.filter(Boolean).join(' '))
    }
  })
  return lines.join('\n')
}
