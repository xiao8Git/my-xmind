import { comments, noteOf, taskProgress, structures, type Doc, type Sheet, type Topic } from '../core/model'
import { visit } from '../core/tree'
import { UNBALANCED } from '../core/extensions'
import { fileBytes, imageType, imageURL } from './assets'
import { readXmind, writeXmind } from './xmind'
import { comparePresentation } from './differences'
import { sameBytes } from './preserve'
import { needsTaskCopy } from './taskCompatibility'

export interface Issue {
  sheet: string
  sid: string
  tid: string
  title: string
  detail: string
}
const known = new Set<string>([
  UNBALANCED,
  ...[
    'map',
    'map.anticlockwise',
    'logic-chart.left',
    'logic-chart.right',
    'map.floating',
    'map.floating.clockwise',
    'map.floating.anticlockwise',
    'structure.column.spreadsheet',
    'structure.spreadsheet.row',
    'timeline.horizontal.down',
    'timeline.horizontal.up',
  ].map((s) => 'org.xmind.ui.' + s),
  ...Object.values(structures).map((v) => v[1]),
])
const internalResource = /^(?:xap|xmind-resource):/i
export function inspectBook(doc: Doc) {
  const issues: Issue[] = []
  const targets = new Set<string>()
  const totals = { sheets: doc.sheets.length, topics: 0, links: 0, images: 0, files: 0, relations: 0 }
  const extras = new Set<string>()
  const references = new Set<Uint8Array>()
  const links: { s: Sheet; t: Topic; to: string }[] = []
  let issueCount = 0
  let taskVariants = 0
  const add = (s: Sheet, t: Topic, detail: string) => {
    issueCount++
    if (issues.length < 200)
      issues.push({ sheet: s.title, sid: s.id, tid: t.id, title: t.title || '未命名主题', detail })
  }
  for (const s of doc.sheets) {
    const onSheet = new Set<string>()
    targets.add(s.id)
    visit(s.rootTopic, ({ node: t }) => {
      totals.topics++
      if (needsTaskCopy(t)) taskVariants++
      targets.add(t.id)
      onSheet.add(t.id)
      for (const item of [...(t.boundaries ?? []), ...(t.summaries ?? [])]) onSheet.add(item.id)
      const checkFile = (uri: string, label: string) => {
        const bytes = fileBytes(uri, doc.assets)
        if (bytes) references.add(bytes)
        if (!bytes?.length) {
          if (label === '图片' && imageURL(uri, doc.assets)) {
            extras.add('内嵌数据图片')
          } else
            add(s, t, internalResource.test(uri) ? label + '资源缺失，建议重新插入' : label + '未打包在文件中')
        } else if (label === '图片' && !imageType(bytes)) add(s, t, '图片格式无法预览，原始数据会保留')
      }
      if (t.image) {
        totals.images++
        checkFile(t.image.src, '图片')
      }
      const audio = t.zt?.audio
      if (audio) {
        totals.files++
        checkFile(audio.src, '语音')
        extras.add('语音备注')
      }
      if (t.href && t.href !== audio?.src) {
        if (internalResource.test(t.href)) {
          totals.files++
          checkFile(t.href, '附件')
        } else {
          totals.links++
          if (t.href.startsWith('xmind:#')) links.push({ s, t, to: t.href.slice(7) })
          else if (!/^(?:https?:|mailto:)/i.test(t.href))
            add(s, t, '本机文件或特殊协议链接，在其他设备上可能无法打开')
        }
      }
      if (t.zt?.task?.milestone || t.zt?.task?.dependsOn?.length) extras.add('排期依赖与里程碑')
      if (t.zt?.idea) extras.add('便签整理状态')
      if (t.zt?.icon) extras.add('自定义图标')
      if (t.structureClass && !known.has(t.structureClass)) extras.add('其他导图结构')
    })
    for (const r of s.relationships ?? []) {
      totals.relations++
      if (!onSheet.has(r.end1Id) || !onSheet.has(r.end2Id)) {
        add(
          s,
          {
            id: targets.has(r.end1Id) ? r.end1Id : targets.has(r.end2Id) ? r.end2Id : s.rootTopic.id,
            title: r.title || '联系线',
          },
          '联系线缺少有效端点',
        )
      }
    }
  }
  for (const { s, t, to } of links) if (!targets.has(to)) add(s, t, '内部链接指向的画布或主题已不存在')
  return { issues, issueCount, totals, extras: [...extras], resources: references.size, taskVariants }
}

// Check content separately from presentation so a failed check is actionable.
function sheetSignature(s: Sheet) {
  const topics: unknown[] = []
  visit(s.rootTopic, ({ node: n, parent, group, index }) => {
    topics.push([
      n.id,
      n.title,
      parent?.id,
      group,
      index,
      n.branch,
      n.href,
      n.image?.src,
      noteOf(n),
      n.labels ?? [],
      n.markers?.map((m) => m.markerId) ?? [],
      comments(n).map((c) => [c.author, c.content]),
      n.boundaries?.map((b) => [b.range, b.title ?? '']) ?? [],
      n.summaries?.map((a) => [a.range, a.topicId]) ?? [],
      n.zt?.audio?.src,
      n.zt?.math,
      n.zt?.task?.owner || '',
      n.zt?.task?.start || '',
      n.zt?.task?.due || '',
      n.zt?.task ? (taskProgress(n) ?? 0) : undefined,
      n.zt?.task?.dependsOn ?? [],
      n.zt?.task?.milestone ?? false,
    ])
  })
  return JSON.stringify([
    s.id,
    s.title,
    topics,
    s.relationships?.map((r) => [r.id, r.title ?? '', r.end1Id, r.end2Id]) ?? [],
  ])
}
export function verifyBook(doc: Doc, bytes: Uint8Array, warnings?: string[]) {
  const again = readXmind(bytes, '检查副本.xmind')
  if (doc.sheets.length !== again.sheets.length) throw new Error('重新读取后画布数量不一致。')
  for (const [index, s] of doc.sheets.entries()) {
    if (sheetSignature(s) !== sheetSignature(again.sheets[index]))
      throw new Error('「' + s.title + '」重新读取后部分主题或联系线有变化，请保留原件。')
    const change = comparePresentation(s, again.sheets[index], again.source === 'modern')
    if (change) {
      const message = '「' + s.title + '」的' + change + '重新读取后发生变化'
      if (doc.source === again.source || (again.source === 'modern' && doc.source !== 'classic'))
        throw new Error(message + '，已停止写入，请保留原文件。')
      warnings?.push(message)
    }
  }
  let count = 0
  for (const [name, expected] of Object.entries(doc.assets)) {
    const data = again.assets[name]
    if (!data || data.length !== expected.length) throw new Error('重新读取后有资源缺失或长度不符。')
    for (let i = 0; i < data.length; i++)
      if (data[i] !== expected[i]) throw new Error('重新读取后有资源发生变化。')
    count++
  }
  return count
}
export function checkedArchive(doc: Doc, classic: boolean, active: string, thumbnail?: Uint8Array) {
  const bytes = writeXmind(doc, { classic, active, thumbnail })
  const warnings: string[] = []
  const count = verifyBook(doc, bytes, warnings)
  return { bytes, count, warnings, identical: sameBytes(doc.original, bytes) }
}
