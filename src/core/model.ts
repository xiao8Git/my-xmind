import { titleRuns, styled, reviseRuns, noteRuns, richNote } from './rich'
// Keep the native Xmind tree as the editing model. Unrecognised members survive
// an edit because we never rebuild topics from a narrow list of fields.
export type Properties = Record<string, string>
export interface Style {
  id: string
  properties: Properties
  type?: string
  [key: string]: unknown
}
export interface Point {
  x: number
  y: number
}
export type ControlPoint = Point | { angle: number; amount: number }
export type ChildGroup = 'attached' | 'detached' | 'summary' | 'callout'
export const groups: ChildGroup[] = ['attached', 'detached', 'summary', 'callout']
export interface Annotation {
  id: string
  class: 'boundary' | 'summary'
  range: string
  title?: string
  topicId?: string
  style?: Style
  [key: string]: unknown
}
export interface Relationship {
  id: string
  class: 'relationship'
  title?: string
  end1Id: string
  end2Id: string
  style?: Style
  controlPoints?: Record<string, ControlPoint>
  [key: string]: unknown
}
export interface Comment {
  id: string
  author: string
  content: string
  time?: number
  creationTime?: number
  resolved?: boolean
}
export function comments(t: Topic): Comment[] {
  return Array.isArray(t.comments)
    ? t.comments.filter((c) => c && typeof c.content === 'string' && typeof c.author === 'string')
    : []
}
export function commentTime(c: Comment) {
  const n = Number(c.time ?? c.creationTime)
  return Number.isFinite(n) && n > 0 && n < 8640000000000000 ? n : undefined
}
export interface Task {
  dependsOn?: string[]
  milestone?: boolean
  owner?: string
  start?: string
  due?: string
  progress?: number
}
export interface TopicExtras {
  icon?: string
  idea?: { author: string }
  task?: Task
  side?: 'left' | 'right'
  numbering?: boolean
  imagePosition?: 'top' | 'bottom' | 'left' | 'right'
  attachmentName?: string
  math?: string
  audio?: { src: string; name: string }
}
export interface NativeNumbering {
  numberFormat?: string
  prependingNumbers?: string
  prefix?: string
  suffix?: string
  separator?: string
  [key: string]: unknown
}
export interface Topic {
  id: string
  numbering?: NativeNumbering
  class?: string
  title: string
  titleUnedited?: boolean
  attributedTitle?: unknown
  structureClass?: string
  branch?: string
  children?: Partial<Record<ChildGroup, Topic[]>>
  notesDisplay?: 'icon' | 'block'
  notes?: { plain?: { content: string }; [key: string]: unknown }
  markers?: { markerId: string; [key: string]: unknown }[]
  labels?: string[]
  href?: string
  style?: Style
  image?: { src: string; width?: number; height?: number; align?: string; [key: string]: unknown }
  position?: Point
  customWidth?: number
  summaries?: Annotation[]
  boundaries?: Annotation[]
  zt?: TopicExtras
  [key: string]: unknown
}
export type Connector = 'curve' | 'elbow' | 'straight' | 'rounded' | 'bight' | 'fold' | 'roundedFold' | 'tapered'
export interface Design {
  theme: string
  branchColors?: string[]
  centerColor?: string
  font?: string
  line: Connector
  background?: string
  rainbow: boolean
  compact: boolean
  showTasks: boolean
  dots: boolean
  balance: boolean
  lineWidth: number
  spacing: number
}
export interface Sheet {
  id: string
  class?: string
  title: string
  rootTopic: Topic
  topicPositioning?: 'free' | 'fixed'
  relationships?: Relationship[]
  style?: Style
  theme?: Record<string, unknown>
  zt?: Partial<Design>
  [key: string]: unknown
}
export type Source = 'modern' | 'classic' | 'new' | 'text'
export type Assets = Record<string, Uint8Array>
export interface Doc {
  name: string
  source: Source
  // Exact package for local, same-format round trips. Never send this
  // archive to peers or include it in a branch, JSON or Office export.
  original?: Uint8Array
  sheets: Sheet[]
  assets: Assets
  metadata?: Record<string, unknown>
  manifest?: Record<string, unknown>
}
export const structures = {
  mind: ['思维导图', 'org.xmind.ui.map.clockwise'],
  right: ['逻辑图 · 向右', 'org.xmind.ui.logic.right'],
  left: ['逻辑图 · 向左', 'org.xmind.ui.logic.left'],
  down: ['组织结构图', 'org.xmind.ui.org-chart.down'],
  up: ['倒置组织图', 'org.xmind.ui.org-chart.up'],
  tree: ['树形图 · 向右', 'org.xmind.ui.tree.right'],
  treeLeft: ['树形图 · 向左', 'org.xmind.ui.tree.left'],
  brace: ['括号图 · 向右', 'org.xmind.ui.brace.right'],
  braceLeft: ['括号图 · 向左', 'org.xmind.ui.brace.left'],
  timeline: ['水平时间轴', 'org.xmind.ui.timeline.horizontal'],
  vertical: ['垂直时间轴', 'org.xmind.ui.timeline.vertical'],
  fish: ['鱼骨图 · 头朝左', 'org.xmind.ui.fishbone.leftHeaded'],
  fishRight: ['鱼骨图 · 头朝右', 'org.xmind.ui.fishbone.rightHeaded'],
  table: ['树型表格', 'org.xmind.ui.treetable'],
  matrix: ['矩阵图 · 行', 'org.xmind.ui.spreadsheet'],
  matrixColumn: ['矩阵图 · 列', 'org.xmind.ui.spreadsheet.column'],
  grid: ['网格图', 'org.xmind.ui.grid'],
} as const
export type Structure = keyof typeof structures
export function structureOf(topic: Topic): Structure {
  const key = topic.structureClass ?? ''
  const known = (Object.keys(structures) as Structure[]).find((k) => key === structures[k][1])
  if (known) return known
  if (key === 'org.xmind.ui.logic-chart.right') return 'right'
  if (key === 'org.xmind.ui.logic-chart.left') return 'left'
  if (key === 'org.xmind.ui.structure.column.spreadsheet') return 'matrixColumn'
  if (key.includes('timeline')) return key.includes('vertical') ? 'vertical' : 'timeline'
  if (key.includes('fishbone')) return 'fish'
  if (key.includes('brace.')) return 'brace'
  if (key.includes('treetable')) return 'table'
  if (key.includes('tree.')) return 'tree'
  if (key.includes('spreadsheet')) return 'matrix'
  return 'mind'
}
export const freeLayoutFor = (topic: Topic) => ['mind', 'right', 'left', 'up', 'down'].includes(structureOf(topic))
export function id() {
  const bytes = new Uint8Array(13)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
export const newTopic = (title: string, additions: Partial<Topic> = {}): Topic => ({
  id: id(),
  class: 'topic',
  title,
  ...additions,
})

export const newSheet = (title = '画布 1', root = '中心主题', structure: Structure = 'mind'): Sheet => ({
  id: id(),
  class: 'sheet',
  title,
  rootTopic: newTopic(root, { structureClass: structures[structure][1] }),
  zt: { theme: 'aurora' },
})
export const newDoc = (name = '未命名导图', sheet = newSheet()): Doc => ({
  name,
  source: 'new',
  sheets: [sheet],
  assets: {},
})
export function setTitle(topic: Topic | Relationship | Annotation, value: string) {
  if (topic.title === value) return
  const old = topic.attributedTitle && titleRuns(topic.title ?? '', topic.attributedTitle)
  topic.title = value
  delete topic.titleUnedited
  if (Array.isArray(old) && styled(old) && value) topic.attributedTitle = reviseRuns(old, value)
  else delete topic.attributedTitle
}
export function setNote(topic: Topic, value: string) {
  if (value === noteOf(topic)) return
  if (value.trim() && (topic.notes?.realHTML || topic.notes?.html))
    topic.notes = richNote(reviseRuns(noteRuns(topic), value))
  else if (value.trim()) topic.notes = { plain: { content: value + '\n' } }
  else delete topic.notes
}
export const noteOf = (topic: Topic) => topic.notes?.plain?.content?.replace(/\n$/, '') ?? ''
export function setStyle(
  target: Topic | Annotation | Relationship | Sheet,
  patch: Record<string, string | undefined>,
) {
  target.style ??= { id: id(), properties: {} }
  const props = (target.style.properties ??= {})
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete props[key]
    else props[key] = value
  }
}
export const taskMarkers = [
  'task-start',
  'task-oct',
  'task-quarter',
  'task-3oct',
  'task-half',
  'task-5oct',
  'task-3quar',
  'task-7oct',
  'task-done',
]
export const priorities = Array.from({ length: 7 }, (_, idx) => 'priority-' + (idx + 1))
export const markerColors = ['red', 'orange', 'green', 'blue', 'dark-blue', 'purple', 'gray']
export const markerGroups: [string, string[]][] = [
  ['优先级', priorities],
  ['任务进度', [...taskMarkers, 'task-pause']],
  ['旗帜', markerColors.map((c) => 'flag-' + c)],
  ['星标', markerColors.map((c) => 'star-' + c)],
  ['成员', markerColors.map((c) => 'people-' + c)],
  ['表情', ['laugh', 'smile', 'surprise', 'boring', 'cry', 'angry', 'embarrass'].map((m) => 'smiley-' + m)],
  ['箭头', ['left', 'right', 'up', 'down', 'left-right', 'up-down', 'refresh'].map((m) => 'arrow-' + m)],
]
export function setMarker(topic: Topic, key: string, value?: string) {
  const remaining = (topic.markers ?? []).filter((m) => !m.markerId.startsWith(key + '-'))
  if (value) remaining.push({ markerId: value })
  if (remaining.length) topic.markers = remaining
  else delete topic.markers
  if (key === 'task' && topic.zt?.task) {
    if (value && taskMarkers.includes(value))
      topic.zt.task.progress = Math.round(taskMarkers.indexOf(value) * 12.5)
    else delete topic.zt.task.progress
  }
}
export function taskProgress(t: Topic) {
  const index = taskMarkers.indexOf(t.markers?.find((m) => m.markerId.startsWith('task-'))?.markerId ?? '')
  return t.zt?.task?.progress ?? (index >= 0 ? Math.round(index * 12.5) : undefined)
}
export const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(n, low))
export const safeNumber = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback
export const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value))
