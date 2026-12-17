import { clamp, taskProgress, type Topic, type Task, type Sheet } from './model'
import { day, iso, localDay } from './tasks'
import { visit } from './tree'

export const TASK = 'org.xmind.ui.task'
export const NUMBER = 'org.xmind.ui.numbering'
export const MATH = 'org.xmind.ui.mathJax'
export const UNBALANCED = 'org.xmind.ui.map.unbalanced'
export function rightNumber(topic: Topic) {
  if (topic.structureClass !== UNBALANCED || !Array.isArray(topic.extensions)) return
  const fields = topic.extensions.find((e) => e?.provider === UNBALANCED)?.content
  const raw = Array.isArray(fields)
    ? fields.find((x) => x?.name === 'right-number')?.content
    : (fields?.['right-number'] ?? fields?.rightNumber)
  if (typeof raw !== 'string' && typeof raw !== 'number') return
  const n = Number(raw)
  if (Number.isSafeInteger(n) && n >= 0) return Math.min(n, topic.children?.attached?.length ?? 0)
}
export const AUDIO = 'org.xmind.ui.audionotes'
type Fields = Record<string, unknown>
type Extension = { provider: string; content: Fields }
const isFields = (v: unknown): v is Fields => Boolean(v) && !Array.isArray(v) && typeof v === 'object'
export function extension(t: Topic, provider: string): Extension | undefined {
  if (!Array.isArray(t.extensions)) return
  return t.extensions.find((item) => item?.provider === provider && isFields(item.content))
}
export function eraseExtension(t: Topic, ...names: string[]) {
  if (!Array.isArray(t.extensions)) return
  t.extensions = t.extensions.filter((ext) => !names.includes(ext?.provider))
  if (!(t.extensions as unknown[]).length) delete t.extensions
}
export function assignExtension(t: Topic, provider: string, content: Fields) {
  const previous = extension(t, provider)
  if (previous) previous.content = { ...previous.content, ...content }
  else t.extensions = [...(Array.isArray(t.extensions) ? t.extensions : []), { provider, content }]
}
export const providers = [TASK, 'org.xmind.ui.taskInfo', 'org.xmind.ui.todo']
function taskExtension(t: Topic) {
  for (const p of providers) {
    const item = extension(t, p)
    if (item) return item
  }
}
function dateValue(v: unknown) {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) {
    const date = v.slice(0, 10)
    const n = day(date)
    return n !== undefined && iso(n) === date ? date : undefined
  }
  const raw = typeof v === 'string' && /^\d{10,13}$/.test(v) ? Number(v) : v
  if (typeof raw !== 'number' || !Number.isFinite(raw) || Math.abs(raw) > 253402300799999) return
  const t = new Date(raw >= 1e9 && raw < 1e10 ? raw * 1000 : raw)
  return iso(localDay(t))
}
function timestamp(date: string, end = false) {
  return new Date(date + (end ? 'T23:59:59.999' : 'T00:00:00')).getTime()
}
// Date-only edits must not replace an imported time of day, time zone,
// numeric precision or field convention. Date objects use local calendar
// arithmetic so shifting across a daylight-saving transition keeps the hour.
function editDate(previous: unknown, value: string, end: boolean) {
  if (typeof previous === 'string' && /^\d{4}-\d{2}-\d{2}/.test(previous)) return value + previous.slice(10)
  const raw = typeof previous === 'string' && /^\d{10,13}$/.test(previous) ? Number(previous) : previous
  if (typeof raw === 'number' && dateValue(raw)) {
    const seconds = raw >= 1e9 && raw < 1e10
    const local = new Date(seconds ? raw * 1000 : raw)
    const [year, month, date] = value.split('-').map(Number)
    local.setFullYear(year, month - 1, date)
    const edited = seconds ? local.getTime() / 1000 : local.getTime()
    return typeof previous === 'string' ? String(edited) : edited
  }
  return timestamp(value, end)
}
function percentage(raw: unknown) {
  if (typeof raw === 'string' && /^\d+(?:\.\d+)?%$/.test(raw)) return clamp(Math.round(parseFloat(raw)), 0, 100)
  const n = typeof raw === 'string' && /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : raw
  if (typeof n === 'number' && Number.isFinite(n)) return clamp(Math.round(n * (n <= 1 ? 100 : 1)), 0, 100)
}
function editProgress(previous: unknown, progress: number) {
  if (typeof previous === 'string' && previous.endsWith('%')) return progress + '%'
  // Plain 1 conventionally denotes 100%. Write a fraction for 1 percent.
  const result = Number(previous) > 1 && progress !== 1 ? progress : progress / 100
  return typeof previous === 'string' ? String(result) : result
}
export function taskFromContent(data: Fields): Task {
  const start = dateValue(data.start ?? data.startDate)
  const due = dateValue(data.due ?? data.dueDate ?? data.endDate)
  const progress =
    percentage(data.progress) ??
    (data.status === 'done' || data.checked === true || data.completed === true ? 100 : 0)
  const assignee = data.assignee ?? data.owner ?? (Array.isArray(data.assignees) ? data.assignees[0] : undefined)
  const owner =
    typeof assignee === 'string'
      ? assignee
      : isFields(assignee) && typeof assignee.name === 'string'
        ? assignee.name
        : undefined
  const milestone = data.milestone === true || data.isMilestone === true
  return {
    progress,
    ...(milestone ? { milestone: true } : {}),
    ...(owner ? { owner } : {}),
    ...(start ? { start } : {}),
    ...(due ? { due } : {}),
  }
}
export type GeneratedExtensions = Record<string, Record<string, Fields>>
function restoreGenerated(t: Topic, generated?: GeneratedExtensions) {
  const written = generated?.[t.id]
  if (!isFields(written)) return
  for (const [name, expected] of Object.entries(written)) {
    const found = extension(t, name)
    if (found && JSON.stringify(found.content) === JSON.stringify(expected)) eraseExtension(t, name)
  }
}
export function readExtensions(sheets: Sheet[], generated?: GeneratedExtensions) {
  for (const s of sheets)
    visit(s.rootTopic, ({ node: t }) => {
      restoreGenerated(t, generated)
      const data = taskExtension(t)?.content
      if (data) {
        const extra = t.zt?.task
        const fields = taskFromContent(data)
        if (
          percentage(data.progress) === undefined &&
          !data.status &&
          !('checked' in data) &&
          !('completed' in data)
        )
          fields.progress = taskProgress(t) ?? 0
        ;(t.zt ??= {}).task = {
          ...(extra?.dependsOn ? { dependsOn: extra.dependsOn } : {}),
          ...(extra?.milestone && !('milestone' in data) && !('isMilestone' in data) ? { milestone: true } : {}),
          ...fields,
        }
        if (
          typeof data.priority === 'number' &&
          data.priority >= 1 &&
          data.priority <= 7 &&
          !t.markers?.some((m) => m.markerId.startsWith('priority-'))
        ) {
          ;(t.markers ??= []).push({ markerId: 'priority-' + data.priority })
        }
      }
      const audio = extension(t, AUDIO)?.content
      const src = audio?.src ?? audio?.href ?? audio?.resource
      if (typeof src === 'string' && src.startsWith('xap:')) {
        ;(t.zt ??= {}).audio = {
          src,
          name: typeof audio?.name === 'string' ? audio.name : (src.split('/').at(-1) ?? '语音备注'),
        }
      }
      const math = extension(t, MATH)?.content ?? extension(t, MATH.toLowerCase())?.content
      if (typeof math?.content === 'string') (t.zt ??= {}).math = math.content
    })
}
export const numberStyles = {
  arabic: '1. 2. 3.',
  uppercase: 'A. B. C.',
  lowercase: 'a. b. c.',
  roman: 'I. II. III.',
} as const
export type NumberStyle = keyof typeof numberStyles
const patterns: Record<NumberStyle, string> = {
  arabic: 'numeral-arabic',
  uppercase: 'alphabet-uppercase',
  lowercase: 'alphabet-lowercase',
  roman: 'numeral-roman',
}
export function patternStyle(pattern: unknown): NumberStyle | undefined {
  return (Object.keys(numberStyles) as NumberStyle[]).find((key) => pattern === patterns[key])
}
export function numberStyle(t: Topic) {
  if (!t.numbering) return
  const key = t.numbering.numberFormat
  if (key === 'org.xmind.numbering.none') return
  return (Object.keys(numberStyles) as NumberStyle[]).find((k) => key === 'org.xmind.numbering.' + k) ?? 'arabic'
}
function ordinal(num: number, format: NumberStyle) {
  if (format === 'uppercase' || format === 'lowercase') {
    let value = ''
    for (let n = num; n > 0; n = Math.floor((n - 1) / 26))
      value = String.fromCharCode(((n - 1) % 26) + (format === 'lowercase' ? 97 : 65)) + value
    return value
  }
  if (format === 'roman' && num < 4000) {
    let text = ''
    for (const [unit, label] of [
      [1000, 'M'],
      [900, 'CM'],
      [500, 'D'],
      [400, 'CD'],
      [100, 'C'],
      [90, 'XC'],
      [50, 'L'],
      [40, 'XL'],
      [10, 'X'],
      [9, 'IX'],
      [5, 'V'],
      [4, 'IV'],
      [1, 'I'],
    ] as const) {
      while (num >= unit) {
        text += label
        num -= unit
      }
    }
    return text
  }
  return String(num)
}
export function hasNumbering(t: Topic) {
  return !!(numberStyle(t) || t.zt?.numbering || t.children?.attached?.some((c) => !!extension(c, NUMBER)))
}
export function setNumbering(t: Topic, enabled: boolean) {
  if (enabled) {
    if (!hasNumbering(t)) t.numbering = { ...t.numbering, numberFormat: 'org.xmind.numbering.arabic' }
  } else {
    delete t.numbering
    if (t.zt) delete t.zt.numbering
    for (const c of t.children?.attached ?? []) eraseExtension(c, NUMBER)
  }
}
export function setBranchStyle(t: Topic, format: NumberStyle) {
  t.numbering = { ...t.numbering, numberFormat: 'org.xmind.numbering.' + format }
  if (t.zt) delete t.zt.numbering
  for (const child of t.children?.attached ?? []) {
    const entry = extension(child, NUMBER)
    if (entry) entry.content.pattern = patterns[format]
  }
}
export function setTopicNumber(t: Topic, style?: NumberStyle, tiered = false, start?: number) {
  if (!style) {
    eraseExtension(t, NUMBER)
    return
  }
  assignExtension(t, NUMBER, { pattern: patterns[style], tiered })
  const content = extension(t, NUMBER)!.content
  if (start != null && Number.isSafeInteger(start) && start >= 1) content.fixedIndex = start - 1
  else delete content.fixedIndex
}
// Older workbooks put a numbering rule on an ancestor. Recent workbooks
// also store explicit per-topic patterns, restart offsets and tiered flags.
export function topicNumbers(root: Topic) {
  const labels = new Map<string, string>()
  function walk(parent: Topic, prior: string, inherited?: NumberStyle) {
    const native = numberStyle(parent) ?? inherited
    let index = 0
    for (const child of parent.children?.attached ?? []) {
      const override = extension(child, NUMBER)?.content
      const kind = override ? patternStyle(override.pattern) : parent.zt?.numbering ? 'arabic' : native
      const tiered = override
        ? !!override.tiered
        : !parent.zt?.numbering && parent.numbering?.prependingNumbers !== 'none'
      let value = ''
      if (kind) {
        const restart = override?.fixedIndex
        if (typeof restart === 'number' && Number.isSafeInteger(restart) && restart >= 0 && restart < 1_000_000)
          index = restart
        value = (tiered ? prior : '') + ordinal(++index, kind) + '.'
        labels.set(child.id, value + ' ')
      }
      walk(child, value, override || parent.zt?.numbering ? undefined : native)
    }
    for (const group of ['summary', 'callout', 'detached'] as const)
      for (const child of parent.children?.[group] ?? []) walk(child, '')
  }
  walk(root, '')
  return labels
}
export function numberFor(t: Topic, parent: Topic, index: number) {
  if (parent.children?.attached?.[index] === t) return topicNumbers(parent).get(t.id) ?? ''
  const ext = extension(t, NUMBER)?.content
  const format = ext
    ? patternStyle(ext.pattern)
    : (numberStyle(parent) ?? (parent.zt?.numbering ? 'arabic' : undefined))
  if (!format) return ''
  return (
    ordinal(typeof ext?.fixedIndex === 'number' && ext.fixedIndex >= 0 ? ext.fixedIndex + 1 : index + 1, format) +
    '. '
  )
}

// Materialize application-only fields into native providers. Keep track of
// generated records so round trips leave imported provider data untouched.
export function writeExtensions(t: Topic, parent: Topic | undefined, generated: GeneratedExtensions) {
  function create(name: string, content: Fields) {
    if (Array.isArray(t.extensions) && t.extensions.some((x) => x?.provider === name)) return
    assignExtension(t, name, content)
    ;(generated[t.id] ??= {})[name] = content
  }
  if (parent?.zt?.numbering) {
    create(NUMBER, { pattern: 'numeral-arabic', tiered: false })
  }
  const task = t.zt?.task
  if (task) {
    const entry = taskExtension(t)
    const original = entry ? taskFromContent(entry.content) : undefined
    const info = entry?.content ?? {}
    const progress = taskProgress(t) ?? 0
    if (!original || original.progress !== progress) {
      info.progress = editProgress(info.progress, progress)
      if (progress === 100) info.status = 'done'
      else if (info.status === 'done') info.status = 'todo'
      if (typeof info.checked === 'boolean') info.checked = progress === 100
      if (typeof info.completed === 'boolean') info.completed = progress === 100
    }
    for (const k of ['start', 'due'] as const)
      if ((original?.[k] ?? '') !== (task[k] ?? '')) {
        const value = task[k]
        const variants = k === 'due' ? ['due', 'dueDate', 'endDate'] : ['start', 'startDate']
        const keys = variants.filter((key) => Object.hasOwn(info, key))
        if (!keys.length) keys.push(k)
        for (const key of keys) {
          if (value && day(value) != null) info[key] = editDate(info[key], value, k === 'due')
          else delete info[key]
        }
      }
    if (!!original?.milestone !== !!task.milestone) {
      if ('isMilestone' in info) info.isMilestone = !!task.milestone
      if ('milestone' in info || !('isMilestone' in info)) info.milestone = !!task.milestone
    }
    if ((original?.owner ?? '') !== (task.owner ?? '')) {
      if (task.owner) {
        // Reassign a display name without reusing another person's account id.
        // Keep additional assignees in their original form and order.
        const assign = (old: unknown) => (isFields(old) ? { name: task.owner } : task.owner)
        if (Array.isArray(info.assignees)) {
          const [first, ...others] = info.assignees
          info.assignees = [assign(first), ...others]
        }
        if ('owner' in info) info.owner = assign(info.owner)
        if ('assignee' in info || (!Array.isArray(info.assignees) && !('owner' in info)))
          info.assignee = assign(info.assignee)
      } else {
        delete info.assignee
        delete info.owner
        delete info.assignees
      }
    }
    const priority = t.markers?.find((m) => m.markerId.startsWith('priority-'))?.markerId
    if (priority && /priority-[1-7]$/.test(priority)) {
      if (!entry || 'priority' in info) info.priority = Number(priority.slice(9))
    } else if (original && typeof info.priority === 'number' && info.priority >= 1 && info.priority <= 7)
      delete info.priority
    if (!entry) create(TASK, info)
  }
  if (t.zt?.math && !extension(t, MATH.toLowerCase())) create(MATH, { content: t.zt.math })
  if (t.zt?.audio) create(AUDIO, { src: t.zt.audio.src, name: t.zt.audio.name })
}
