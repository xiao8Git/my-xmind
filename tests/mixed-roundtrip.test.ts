import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { Editor } from '../src/core/editor'
import { setNote, type Doc } from '../src/core/model'
import { setNumbering } from '../src/core/extensions'
import { indexTree, children } from '../src/core/tree'
import { fromTemplate, templates } from '../src/core/templates'
import { collectContext } from '../src/core/agent'
import { prepare, parseProposal } from '../src/io/proposals'
import { readXmind, writeXmind } from '../src/io/xmind'
import { checkedArchive, inspectBook } from '../src/io/compatibility'
import { sameBytes } from '../src/io/preserve'
import { layout } from '../src/view/layout'

const samples = [
  'official',
  'legacy',
  'xmind-embed-viewer/test-1',
  'xmind-embed-viewer/test-2',
  'xmind-sdk-xml/demo',
  'xmind-sdk-xml/xmind_native_elements',
  'xmind-sdk-xml/xmind_file_structure',
]
const fixture = (name: string) =>
  readXmind(new Uint8Array(readFileSync('tests/fixtures/' + name + '.xmind')), name + '.xmind')
const pic = new Uint8Array(readFileSync('tests/fixtures/symbol.png'))
function reopen(doc: Doc, sid: string, classic = doc.source === 'classic') {
  const checked = checkedArchive(doc, classic, sid)
  const parsed = readXmind(checked.bytes, doc.name)
  expect(sameBytes(checked.bytes, writeXmind(parsed, { classic, active: sid }))).toBe(true)
  return parsed
}
function proposal(doc: Doc, sid: string, tid: string, as: 'children' | 'sheet') {
  const dest = { sid, tid, title: '录制课程' }
  const mode = as === 'sheet' ? 'map' : 'ideas'
  const context = collectContext(doc, sid, [tid], 'branch', false)
  const review = parseProposal(
    '# 课程设计\n- 准备\n  - 采访\n- 拍摄\n  - 摄像\n  - 录音\n- 发布',
    mode,
    context,
    doc,
  )
  return prepare(doc, dest, mode, review, as, { theme: 'aurora', structure: 'down' })
}
describe('AI 与普通编辑交替保存', () => {
  it.each(samples)(
    '%s 原件加任务、图片和分组，跨三次保存并复制画布',
    (name) => {
      const original = fixture(name),
        e = new Editor(original)
      const sid = e.sheet.id
      const root = e.sheet.rootTopic.id
      e.add('child', undefined, '录制课程')
      const id = e.node.id
      e.format({
        'fo:font-size': '17pt',
        'svg:fill': '#3485ac',
        'fo:font-weight': 'bold',
        'line-width': '3pt',
        'line-color': '#d86f1b',
      })
      e.setTask({ progress: 38, owner: '摄影组', start: '2026-12-10', due: '2026-12-18' })
      e.marker('priority-2')
      e.change((s, doc) => {
        const t = indexTree(s.rootTopic).get(id)!.node
        t.labels = ['初稿', '内部评审']
        t.customWidth = 215
        setNote(t, '留出录音时间。\n检查「转场」 & <字幕>。')
        setNumbering(t, true)
        doc.assets['resources/video-logo.png'] = pic
        t.image = { src: 'xap:resources/video-logo.png', width: 84, height: 42, align: 'right' }
      })
      const generated = proposal(e.get().doc, sid, id, 'children')
      e.open(reopen(generated.doc, sid), undefined, sid)
      const branch = e.index.get(id)!.node
      expect(branch.labels).toEqual(['初稿', '内部评审'])
      expect(branch.zt?.task?.progress).toBe(38)
      const branches = children(branch).map((t) => t.id)
      expect(branches).toHaveLength(3)
      e.select(branches.slice(0, 2))
      e.group('boundary')
      e.decorate('现场', { 'line-color': '#324965', 'svg:fill': '#e0effb' })
      e.select(branches.slice(0, 2))
      e.group('summary')
      e.endEdit('拍摄前后')
      e.select([branches[0], branches[2]])
      e.relation()
      e.decorate('校对', { 'line-pattern': 'dash', 'line-color': '#ee7519' })
      e.add('detached', { x: -123.5, y: 450.75 }, '复盘')
      const loose = e.node.id
      e.add('callout', undefined, '12 月')
      e.select([branches[1]])
      e.fold()
      e.open(reopen(e.get().doc, sid), undefined, sid)
      expect(e.index.get(loose)?.node.position).toEqual({ x: -123.5, y: 450.75 })
      expect(e.index.get(branches[1])?.node.branch).toBe('folded')
      expect(e.index.get(id)?.node.boundaries?.[0]?.title).toBe('现场')
      e.addSheet(sid)
      const duplicate = e.sheet.id
      expect(duplicate).not.toBe(sid)
      e.structure('left')
      e.setDesign({ background: '#f4f3fc', theme: 'aurora', rainbow: true, spacing: 115 })
      const added = proposal(e.get().doc, sid, root, 'sheet')
      const result = reopen(added.doc, added.sid)
      expect(result.sheets).toHaveLength(original.sheets.length + 2)
      expect(result.sheets.at(-1)?.rootTopic.title).toBe('课程设计')
      expect(result.sheets.find((s) => s.id === duplicate)?.zt?.background).toBe('#f4f3fc')
      expect(sameBytes(result.assets['resources/video-logo.png'], pic)).toBe(true)
      expect(inspectBook(result).issues.some((i) => /图片资源缺失/.test(i.detail))).toBe(false)
      for (const s of result.sheets)
        expect(layout(s).nodes.every((n) => Number.isFinite(n.x + n.y + n.w + n.h))).toBe(true)
    },
    30000,
  )
  it.each([true, false])(
    '所有模板合并、改风格及再次打开，传统格式 %s',
    (classic) => {
      const e = new Editor(fromTemplate(0))
      e.merge(
        templates.slice(1).map((_, i) => fromTemplate(i + 1)),
        true,
      )
      expect(e.get().doc.sheets.length).toBe(templates.length)
      const first = reopen(e.get().doc, e.sheet.id, classic)
      e.open(first)
      for (const [i, sheet] of first.sheets.entries()) {
        e.switchSheet(sheet.id)
        e.setDesign({
          theme: i % 2 ? 'aurora' : 'ink',
          background: i % 2 ? '#f0f0ff' : '#ffffff',
          line: 'rounded',
          spacing: 100 + i,
        })
        e.format({ 'fo:font-size': 26 + i + 'pt', 'svg:fill': i % 2 ? '#eeaa22' : '#ee5566' })
      }
      const next = reopen(e.get().doc, e.sheet.id)
      e.open(next)
      for (const sheet of next.sheets) {
        e.switchSheet(sheet.id)
        e.format({ 'fo:font-weight': 'bold', 'svg:fill': '#f88613' })
        e.add('child', undefined, '再编辑')
      }
      const result = reopen(e.get().doc, e.sheet.id)
      expect(result.sheets.every((s) => s.rootTopic.style?.properties?.['svg:fill'] === '#f88613')).toBe(true)
    },
    30000,
  )
})
