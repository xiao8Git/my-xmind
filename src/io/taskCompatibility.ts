import { produce } from 'immer'
import { type Doc, type Topic, taskProgress } from '../core/model'
import { assignExtension, extension, providers, TASK, writeExtensions } from '../core/extensions'
import { day, localDay } from '../core/tasks'
import { visit } from '../core/tree'

function millis(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && !(value >= 1e9 && value < 1e10)
}
// Only opt-in exports adapt alternate task providers. Normal edits keep the
// imported timestamp, progress unit, and extension spelling.
export function needsTaskCopy(t: Topic) {
  const task = t.zt?.task
  if (!task) return false
  const info = extension(t, TASK)?.content
  if (!info) return providers.some((p) => p !== TASK && !!extension(t, p))
  return !!(
    (task.start && !millis(info.start)) ||
    (task.due && !millis(info.due)) ||
    (info.progress != null && (typeof info.progress !== 'number' || info.progress > 1 || info.progress < 0)) ||
    (info.progress == null && (taskProgress(t) ?? 0) > 0)
  )
}
function taskTime(date: string, original: unknown, end: boolean) {
  const when = day(date)
  if (when == null) throw new Error('任务日期无效，请先检查。')
  const number = typeof original === 'string' && /^\d{10,13}$/.test(original) ? Number(original) : original
  if (typeof number === 'number') {
    const stamp = millis(number) ? number : number * 1000
    if (Number.isFinite(stamp) && localDay(new Date(stamp)) === when) return stamp
  }
  if (typeof original === 'string' && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(original)) {
    const stamp = Date.parse(original.replace(' ', 'T'))
    if (Number.isFinite(stamp) && localDay(new Date(stamp)) === when) return stamp
  }
  // If a foreign time zone would change the calendar date, retain the date
  // shown in the editor. The underlying alternate date field stays intact.
  return new Date(date + (end ? 'T23:59:59.999' : 'T00:00:00')).getTime()
}
export function modernTaskCopy(doc: Doc) {
  let count = 0
  const next = produce(doc, (draft) => {
    for (const sheet of draft.sheets) {
      visit(sheet.rootTopic, ({ node }) => {
        if (!needsTaskCopy(node) || !node.zt?.task) return
        const task = node.zt.task
        writeExtensions(node, undefined, Object.create(null))
        const native = extension(node, TASK)
        const existing = native?.content ?? providers.map((p) => extension(node, p)?.content).find(Boolean) ?? {}
        const update: Record<string, unknown> = { progress: (taskProgress(node) ?? 0) / 100 }
        if (task.start) update.start = taskTime(task.start, existing.start ?? existing.startDate, false)
        if (task.due) update.due = taskTime(task.due, existing.due ?? existing.dueDate ?? existing.endDate, true)
        if (!native) {
          if (task.owner) update.assignee = task.owner
          if (task.milestone) update.milestone = true
          if (Array.isArray(node.extensions) && node.extensions.some((item) => item?.provider === TASK))
            throw new Error('「' + node.title.slice(0, 40) + '」已有无法识别的任务扩展，未覆盖。')
        }
        assignExtension(node, TASK, update)
        count++
      })
    }
  })
  return { doc: next, count }
}
