import { type Topic } from './model'
import { type RowTask, span, iso, localDay } from './tasks'

export const predecessors = (t: Topic) => t.zt?.task?.dependsOn ?? []
export function wouldCycle(nodes: ReadonlyMap<string, { node: Topic }>, id: string, predecessor: string) {
  const pending = [predecessor]
  const visited = new Set<string>()
  while (pending.length) {
    const current = pending.pop()!
    if (current === id) return true
    if (visited.has(current)) continue
    visited.add(current)
    const entry = nodes.get(current)
    if (entry) pending.push(...predecessors(entry.node))
  }
  return false
}
const weekend = (date: number) => [0, 6].includes(new Date(date * 86400000).getUTCDay())
const workday = (date: number) => (weekend(date) ? date + (weekend(date + 1) ? 2 : 1) : date)
function countWorkdays(a: number, b: number) {
  const days = b - a + 1
  let count = Math.floor(days / 7) * 5
  for (let i = 0; i < days % 7; i++) if (!weekend(a + i)) count++
  return Math.max(1, count)
}
function workEnd(a: number, length: number) {
  const weeks = Math.floor((length - 1) / 5)
  let b = a + weeks * 7
  for (let i = 0; i < (length - 1) % 5; i++) b = workday(b + 1)
  return b
}
export interface Planned {
  id: string
  name: string
  start: string
  due: string
  before: string
}
export function scheduleByDependencies(rows: RowTask[], workingDays = false, today = localDay()) {
  const entries = new Map(rows.map((t) => [t.node.id, t]))
  const next = new Map<string, string[]>()
  const degrees = new Map<string, number>()
  const queue: string[] = []
  const missing = new Set<string>()
  for (const { node } of rows) {
    const deps = [...new Set(predecessors(node))].filter((dep) => {
      if (!entries.has(dep)) {
        missing.add(node.title)
        return false
      }
      return true
    })
    degrees.set(node.id, deps.length)
    if (!deps.length) queue.push(node.id)
    for (const dep of deps) {
      const targets = next.get(dep) ?? []
      targets.push(node.id)
      next.set(dep, targets)
    }
  }
  const changes: Planned[] = []
  const ends = new Map<string, number>()
  for (let n = 0; n < queue.length; n++) {
    const id = queue[n],
      task = entries.get(id)!
    const current = span(task)
    const deps = predecessors(task.node)
      .map((k) => ends.get(k))
      .filter((v): v is number => v !== undefined)
    if (task.progress === 100) {
      if (current) ends.set(id, current.end)
    } else if (current || deps.length || next.has(id)) {
      const earliest = deps.length ? Math.max(...deps) + 1 : -Infinity
      let start = Math.max(earliest, current?.start ?? today)
      if (workingDays) start = workday(start)
      const length =
        task.node.zt?.task?.milestone || !current
          ? 1
          : workingDays
            ? countWorkdays(current.start, current.end)
            : current.end - current.start + 1
      const end = workingDays ? workEnd(start, length) : start + length - 1
      ends.set(id, end)
      if (!current || start !== current.start || end !== current.end)
        changes.push({
          id,
          name: task.node.title,
          start: iso(start),
          due: iso(end),
          before: [task.start, task.due].filter(Boolean).join(' 至 ') || '未排期',
        })
    }
    for (const target of next.get(id) ?? []) {
      const degree = degrees.get(target)! - 1
      degrees.set(target, degree)
      if (!degree) queue.push(target)
    }
  }
  return { changes, cycle: queue.length !== rows.length, missing: [...missing] }
}
export function blockedTasks(rows: RowTask[]) {
  const undone = new Set(rows.filter((t) => t.progress < 100).map((t) => t.node.id))
  return new Set(
    rows
      .filter((t) => t.progress !== 100 && predecessors(t.node).some((k) => undone.has(k)))
      .map((t) => t.node.id),
  )
}
