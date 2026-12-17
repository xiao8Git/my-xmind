import { type Task, type Topic, setMarker, taskMarkers, taskProgress } from './model'
import { day, iso } from './tasks'
import { wouldCycle } from './schedule'

export type TaskEdit = Partial<Pick<Task, 'owner' | 'progress' | 'start' | 'due' | 'milestone'>> & {
  priority?: number
  shiftDays?: number
  shiftDue?: number
}
export const taskFields = {
  owner: '负责人',
  progress: '进度',
  priority: '优先级',
  start: '开始',
  due: '截止',
  shiftDays: '整体平移',
  shiftDue: '移动截止日',
  milestone: '里程碑',
} as const
export type TaskField = keyof typeof taskFields
export const fieldOrder = Object.keys(taskFields) as TaskField[]
export type TaskState = Required<Omit<TaskEdit, 'shiftDays' | 'shiftDue'>>
export function currentTask(node: Topic): TaskState {
  const t = node.zt?.task
  const priority = node.markers?.find((m) => /^priority-[1-7]$/.test(m.markerId))
  return {
    owner: t?.owner ?? '',
    start: t?.start ?? '',
    due: t?.due ?? '',
    progress: taskProgress(node) ?? 0,
    priority: priority ? Number(priority.markerId.slice(-1)) : 0,
    milestone: !!t?.milestone,
  }
}
export function hasTask(node: Topic) {
  return !!node.zt?.task || !!node.markers?.some((m) => m.markerId.startsWith('task-'))
}
function integer(value: unknown, min: number, max: number, message: string) {
  const n = typeof value === 'string' && /^-?\d{1,5}$/.test(value) ? Number(value) : value
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) throw new Error(message)
  return n
}
function date(value: unknown) {
  if (typeof value === 'string' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) {
    const d = day(value)
    if (d !== undefined && iso(d) === value) return value
  }
  throw new Error('请使用有效日期，如 2027-06-30。')
}
// The model can set individual fields, never supply node IDs, replace the
// full task, clear unknown values, or delete existing dependencies.
export function readTaskEdit(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('缺少任务信息。')
  const edit: TaskEdit = {}
  for (const [field, value] of Object.entries(raw)) {
    if (value === undefined) continue
    if (field === 'owner') {
      if (typeof value !== 'string' || !value.trim() || value.length > 80 || /[\u0000-\u001f\u007f]/.test(value))
        throw new Error('请填写有效负责人。')
      edit.owner = value.trim()
    } else if (field === 'progress') {
      edit.progress = integer(
        typeof value === 'string' ? value.replace(/[%％]$/, '') : value,
        0,
        100,
        '任务进度为 0 到 100 的整数。',
      )
    } else if (field === 'priority') {
      edit.priority = integer(
        typeof value === 'string' ? value.replace(/^p/i, '') : value,
        1,
        7,
        '优先级为 P1 到 P7。',
      )
    } else if (field === 'start' || field === 'due') edit[field] = date(value)
    else if (field === 'milestone') {
      if (typeof value !== 'boolean') throw new Error('里程碑格式无效。')
      edit.milestone = value
    } else if (field === 'shiftDays' || field === 'shiftDue') {
      const n = integer(value, -3650, 3650, '日期平移范围为前后 3650 天。')
      if (n) edit[field] = n
    } else throw new Error('包含无法识别的任务字段。')
  }
  if ((edit.shiftDays && (edit.start || edit.due || edit.shiftDue)) || (edit.shiftDue && edit.due))
    throw new Error('同一日期不能同时指定新日期和平移天数。')
  return edit
}
function offset(s: string, delta: number) {
  if (!s) return ''
  return date(iso(day(date(s))! + delta))
}
export function nextTask(node: Topic, edit: TaskEdit): TaskState {
  const { shiftDays, shiftDue, ...fields } = readTaskEdit(edit)
  const prev = currentTask(node)
  const n = { ...prev, ...fields }
  if (shiftDays) {
    if (!prev.start && !prev.due) throw new Error('没有可平移的日期。')
    n.start = offset(prev.start, shiftDays)
    n.due = offset(prev.due, shiftDays)
  }
  if (shiftDue) {
    if (!prev.due) throw new Error('没有可以调整的截止日。')
    n.due = offset(prev.due, shiftDue)
  }
  if (n.milestone) {
    if (fields.due && fields.start && fields.due !== fields.start) throw new Error('里程碑只能安排在同一天。')
    const point = fields.start ?? fields.due ?? (shiftDue ? n.due : undefined)
    if (point) n.start = n.due = point
    if (n.start && n.due && n.start !== n.due) throw new Error('跨天任务改为里程碑需要指定日期。')
    n.start = n.due = n.start || n.due
  }
  if (n.start && n.due && n.start > n.due) throw new Error('开始日期不能晚于截止日期。')
  return n
}

export function describeField(key: TaskField, value: string | number | boolean | undefined) {
  if (value === undefined || value === '') return '未设置'
  if (key === 'priority') return value ? 'P' + value : '未设置'
  if (key === 'progress') return value + '%'
  if (key === 'milestone') return value ? '是' : '否'
  if (key === 'shiftDays' || key === 'shiftDue')
    return (Number(value) > 0 ? '推迟' : '提前') + Math.abs(Number(value)) + ' 天'
  return String(value)
}
export function describeTask(edit: TaskEdit) {
  return fieldOrder
    .filter((k) => edit[k] !== undefined)
    .map((k) => taskFields[k] + ' ' + describeField(k, edit[k]))
    .join(' · ')
}

type TaskIndex = ReadonlyMap<string, { node: Topic }>
export function updateTask(node: Topic, raw: TaskEdit, index: TaskIndex, after: string[] = []) {
  const edit = readTaskEdit(raw)
  if (!Object.keys(edit).length && !after.length) throw new Error('请保留至少一个任务字段。')
  const previous = currentTask(node)
  const next = nextTask(node, edit)
  if (after.length > 40) throw new Error('一次最多新增 40 项前置任务。')
  const deps = new Set(node.zt?.task?.dependsOn ?? [])
  const added = after.filter((id) => !deps.has(id))
  for (const id of added) {
    const entry = index.get(id)
    if (!entry || !hasTask(entry.node)) throw new Error('请使用同一画布中已有的任务作为前置任务。')
    if (wouldCycle(index, node.id, id)) throw new Error('不能添加循环依赖。')
    deps.add(id)
  }
  const paused = node.markers?.some((m) => m.markerId === 'task-pause')
  const writeProgress = edit.progress !== undefined && (!!paused || taskProgress(node) !== next.progress)
  const patch: Task = {}
  for (const k of ['owner', 'start', 'due'] as const) if (previous[k] !== next[k]) patch[k] = next[k]
  if (previous.milestone !== next.milestone) patch.milestone = next.milestone
  if (writeProgress) patch.progress = next.progress
  if (added.length) patch.dependsOn = [...deps]
  const priority = next.priority !== previous.priority
  if (!priority && !Object.keys(patch).length) return false
  if (priority) setMarker(node, 'priority', 'priority-' + next.priority)
  if (Object.keys(patch).length) {
    if (writeProgress || !hasTask(node))
      setMarker(
        node,
        'task',
        taskMarkers[next.progress === 100 ? 8 : Math.min(7, Math.round(next.progress / 12.5))],
      )
    const task = { ...node.zt?.task, ...patch }
    if (!paused && task.progress === undefined) task.progress = next.progress
    ;(node.zt ??= {}).task = task
  }
  return true
}

export const batchFilters = {
  unfinished: '未完成的任务',
  active: '所有已有任务',
  unassigned: '未指派的任务',
  unscheduled: '未排期的任务',
  chosen: '仅选中的主题',
}
export type TaskBatch = { filter: keyof typeof batchFilters; field: TaskField; value: string }
export const batchDefaults: TaskBatch = { filter: 'unfinished', field: 'shiftDays', value: '2' }
export function matchesBatch(node: Topic, selected: boolean, filter: TaskBatch['filter']) {
  if (filter === 'chosen') return selected
  if (!hasTask(node)) return false
  const task = currentTask(node)
  if (filter === 'unfinished') return task.progress < 100
  if (filter === 'unassigned') return !task.owner
  if (filter === 'unscheduled') return !task.start && !task.due
  return filter === 'active'
}
export function batchValue(batch: TaskBatch) {
  if (!Object.hasOwn(taskFields, batch.field) || !Object.hasOwn(batchFilters, batch.filter))
    throw new Error('请重新选择任务条件。')
  const value = batch.field === 'milestone' ? batch.value === 'true' : batch.value
  const edit = readTaskEdit({ [batch.field]: value })
  if (!Object.keys(edit).length) throw new Error('请填写提前或推迟的天数。')
  return edit
}
