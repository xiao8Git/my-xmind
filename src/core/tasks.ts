import { type Sheet, type Topic, taskProgress } from './model'
import { children, visit } from './tree'
import { designOf } from './design'
export interface RowTask {
  node: Topic
  progress: number
  owner: string
  start: string
  due: string
  parent: string
  tint: string
  explicit: boolean
  paused: boolean
  priority?: string
}
export const dayMs = 86400000
export function iso(day: number) {
  return new Date(day * dayMs).toISOString().slice(0, 10)
}
export function localDay(date = new Date()) {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / dayMs)
}
export function day(s: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined
  const date = Date.parse(s + 'T00:00:00Z')
  if (isNaN(date)) return undefined
  return Math.floor(date / dayMs)
}
export function taskRows(sheet: Sheet, includeLeaves: boolean) {
  const result: RowTask[] = []
  const design = designOf(sheet)
  let main = 0
  visit(sheet.rootTopic, ({ node, parent, index, depth, group }) => {
    if (depth === 1) main = index
    const task = node.zt?.task,
      progress = taskProgress(node)
    const paused = node.markers?.some((m) => m.markerId === 'task-pause') ?? false
    const explicit = !!task || progress !== undefined || paused
    if (!explicit && !(includeLeaves && parent && !children(node).length && group === 'attached')) return
    result.push({
      node,
      progress: progress ?? 0,
      owner: task?.owner ?? '',
      start: task?.start ?? '',
      due: task?.due ?? '',
      parent: parent?.title ?? sheet.title,
      tint: design.colors.colors[main % design.colors.colors.length],
      explicit,
      paused,
      priority: node.markers?.find((m) => m.markerId.startsWith('priority-'))?.markerId,
    })
  })
  return result
}
export const overdue = (task: RowTask) => task.progress < 100 && (day(task.due) ?? Infinity) < localDay()
export function span(task: RowTask) {
  const a = day(task.start),
    b = day(task.due)
  if (a === undefined && b === undefined) return undefined
  const start = a ?? b!,
    end = b ?? a!
  return { start: Math.min(start, end), end: Math.max(start, end) }
}
export type BarDrag = 'move' | 'start' | 'end' | 'new'
export function dragDates(a: number, b: number, mode: BarDrag, delta: number) {
  if (mode === 'new') return { a: Math.min(a, a + delta), b: Math.max(a, a + delta) }
  if (mode === 'start') return { a: Math.min(a + delta, b), b }
  if (mode === 'end') return { a, b: Math.max(b + delta, a) }
  return { a: a + delta, b: b + delta }
}
