import { it, expect } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { newTopic, setStyle, setTitle, setNote } from '../src/core/model'
import { children, insert } from '../src/core/tree'
import { collectContext } from '../src/core/agent'
import { layout } from '../src/view/layout'
import { readXmind } from '../src/io/xmind'
import { checkedArchive } from '../src/io/compatibility'
import { prepare, parseProposal, standalonePreview } from '../src/io/proposals'
import { sameBytes } from '../src/io/preserve'
import { unpack } from '../src/io/archive'

it('在 Xmind 原始主题上用等宽标题替换分段文字，对照另存副本和内联改写的位置与样式', () => {
  const doc = readXmind(
    new Uint8Array(readFileSync('tests/fixtures/xmind-embed-viewer/test-1.xmind')),
    '版式对照.xmind',
  )
  const [sheet] = doc.sheets
  sheet.title = '活动计划'
  const root = sheet.rootTopic
  setTitle(root, '春季读书会')
  root.attributedTitle = [
    { text: '春季', 'fo:color': '#FFD245' },
    { text: '读书会', 'fo:font-weight': 'bold', 'fo:color': '#FFFFFF' },
  ]
  root.customWidth = 212
  setStyle(root, { 'fo:font-size': '24pt', 'svg:fill': '#24366C', 'fo:color': '#FFFFFF' })
  const [a, b, c] = children(root)
  setTitle(a, '活动策划')
  setTitle(b, '场地安排')
  setTitle(c, '回访记录')
  a.labels = ['周末', '线下']
  setStyle(a, { 'svg:fill': '#E1F6FB', 'fo:color': '#194C73', 'line-color': '#2585C5', 'line-width': '3pt' })
  b.customWidth = 140
  setStyle(b, {
    'fo:font-style': 'italic',
    'fo:color': '#1C5C36',
    'svg:fill': '#DCF8D9',
    'line-color': '#2CB262',
    'border-line-width': '2pt',
    'border-line-color': '#218E64',
    'shape-class': 'org.xmind.topicShape.roundedRect',
  })
  setStyle(c, { 'fo:color': '#88340C', 'svg:fill': '#FFF0D7', 'line-color': '#F39530' })
  insert(a, [newTopic('收集意见'), newTopic('确定日期', { markers: [{ markerId: 'priority-1' }] })])
  insert(b, [newTopic('确认人数'), newTopic('布置现场')])
  insert(c, [newTopic('撰写总结'), newTopic('照片归档')])
  setNote(c, '收集活动反馈')
  root.boundaries = [{ id: 'test-boundary', class: 'boundary', range: '(1,1)', title: '准备' }]
  sheet.relationships = [
    {
      class: 'relationship',
      id: 'rel-1',
      title: '反馈',
      end1Id: c.id,
      end2Id: a.id,
      controlPoints: { 0: { angle: 0.32, amount: 0.44 }, 1: { angle: -0.3, amount: 0.26 } },
    },
  ]
  const first = checkedArchive(doc, false, sheet.id)
  const source = readXmind(first.bytes, '原始样式.xmind')
  const sid = sheet.id,
    dest = { sid, tid: root.id, title: root.title }
  const context = collectContext(source, sid, [], 'sheet', false, true)
  const answer = {
    titles: context.refs.map((r) =>
      r.n === 1 ? { n: 1, text: '夏季摄影展', parts: ['夏季', '摄影展'] } : { n: r.n, text: r.title },
    ),
  }
  const outputs = [first.bytes]
  for (const mode of ['polish', 'adapt'] as const) {
    const proposal = parseProposal(JSON.stringify(answer), mode, context, source)
    expect(proposal.warnings).toEqual([])
    const before = layout(source.sheets[0])
    const next = prepare(source, dest, mode, proposal, 'changes', { structure: 'grid', theme: 'ink' })
    const book = mode === 'adapt' ? standalonePreview(next) : next.doc
    const bytes = checkedArchive(book, false, next.sid).bytes
    const again = readXmind(bytes, '复核.xmind')
    expect(again.sheets).toHaveLength(1)
    const page = again.sheets[0]
    expect(page.rootTopic.title).toBe('夏季摄影展')
    expect(page.rootTopic.attributedTitle).toMatchObject([
      { text: '夏季', 'fo:color': '#FFD245' },
      { text: '摄影展', 'fo:font-weight': 'bold' },
    ])
    const after = layout(page)
    expect(after.nodes.map((n) => [n.x, n.y, n.w, n.h])).toEqual(before.nodes.map((n) => [n.x, n.y, n.w, n.h]))
    if (mode === 'polish') {
      const a = unpack(first.bytes),
        b = unpack(bytes)
      expect(Object.keys(a).filter((k) => !sameBytes(a[k], b[k]))).toEqual(['content.json'])
    } else expect(next.doc.sheets[0]).toBe(source.sheets[0])
    outputs.push(bytes)
  }
  if (process.env.ZHITU_LAYOUT_FIXTURES === '1') {
    mkdirSync('.cache/fixtures', { recursive: true })
    for (const [i, name] of ['原图', '改写', '副本'].entries())
      writeFileSync('.cache/fixtures/枝图样式' + name + '.xmind', outputs[i])
  }
})
