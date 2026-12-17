import { comments, noteOf, taskProgress, type Topic, type Sheet } from './model'
import { visit } from './tree'

export const filters = {
  any: '全部内容',
  notes: '有备注',
  todo: '未完成任务',
  done: '已完成任务',
  milestone: '里程碑',
  comments: '未解决评论',
  labels: '有标签',
  markers: '有标记',
  links: '有链接',
  attachments: '有附件',
  image: '图片或公式',
  voice: '有语音',
  folded: '已折叠',
}
export interface QueryOptions {
  scope?: 'current' | 'all'
  mode?: keyof typeof filters
  label?: string
  marker?: string
  owner?: string
  dim?: boolean
}
export function hasFilter(o?: QueryOptions) {
  return !!(o && ((o.mode && o.mode !== 'any') || o.label || o.marker || o.owner))
}
export function matching(node: Topic, q: string, o: QueryOptions = {}) {
  if (
    (o.label && !node.labels?.includes(o.label)) ||
    (o.marker && !node.markers?.some((m) => m.markerId === o.marker)) ||
    (o.owner && node.zt?.task?.owner !== o.owner)
  )
    return false
  const progress =
    taskProgress(node) ?? (node.zt?.task || node.markers?.some((m) => m.markerId === 'task-pause') ? 0 : undefined)
  switch (o.mode) {
    case 'notes':
      if (!noteOf(node) && !node.notes?.html) return false
      break
    case 'todo':
      if (progress == null || progress === 100) return false
      break
    case 'done':
      if (progress !== 100) return false
      break
    case 'milestone':
      if (!node.zt?.task?.milestone) return false
      break
    case 'comments':
      if (!comments(node).some((c) => !c.resolved)) return false
      break
    case 'labels':
      if (!node.labels?.length) return false
      break
    case 'markers':
      if (!node.markers?.length) return false
      break
    case 'links':
      if (!node.href || node.href.startsWith('xap:')) return false
      break
    case 'attachments':
      if (!node.href?.startsWith('xap:')) return false
      break
    case 'image':
      if (!node.image) return false
      break
    case 'voice':
      if (!node.zt?.audio) return false
      break
    case 'folded':
      if (node.branch !== 'folded') return false
      break
  }
  const query = q.toLowerCase()
  return !q || [node.title, noteOf(node), ...(node.labels ?? [])].some((str) => str.toLowerCase().includes(query))
}
export function filterOptions(sheets: Sheet[]) {
  const labels = new Set<string>(),
    owners = new Set<string>(),
    markers = new Set<string>()
  for (const sheet of sheets)
    visit(sheet.rootTopic, ({ node }) => {
      node.labels?.forEach((v) => labels.add(v))
      if (node.zt?.task?.owner) owners.add(node.zt.task.owner)
      node.markers?.forEach((m) => markers.add(m.markerId))
    })
  return { labels: [...labels].sort(), owners: [...owners].sort(), markers: [...markers].sort() }
}
const tasks = ['未开始', '1/8', '1/4', '3/8', '一半', '5/8', '3/4', '7/8', '完成']
const values: Record<string, string> = {
  red: '红色',
  orange: '橘色',
  green: '绿色',
  blue: '蓝色',
  'dark-blue': '深蓝',
  purple: '紫色',
  gray: '灰色',
}
const kinds: Record<string, string> = { flag: '旗帜', star: '星标', people: '成员', smiley: '表情', arrow: '箭头' }
export function markerLabel(value: string) {
  if (value.startsWith('priority-')) return '优先级 ' + value.slice(9)
  if (value.startsWith('task-'))
    return (
      '进度 · ' +
      (tasks[
        ['start', 'oct', 'quarter', '3oct', 'half', '5oct', '3quar', '7oct', 'done'].indexOf(value.slice(5))
      ] ?? '暂停')
    )
  const kind = value.split('-')[0],
    suffix = value.slice(kind.length + 1)
  return Object.hasOwn(kinds, kind)
    ? kinds[kind] + ' · ' + (Object.hasOwn(values, suffix) ? values[suffix] : suffix)
    : value
}
