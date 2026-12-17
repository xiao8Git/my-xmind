import { it, expect } from 'vitest'
import {
  titleRuns,
  reviseRuns,
  runStyle,
  formatRuns,
  richNote,
  htmlNoteRuns,
  plainRuns,
  noteRuns,
} from '../src/core/rich'
import { newDoc, newTopic, setTitle, setNote, noteOf } from '../src/core/model'
import { Editor } from '../src/core/editor'
import { insert } from '../src/core/tree'
import { layout } from '../src/view/layout'
import { writeXmind, readXmind } from '../src/io/xmind'
import { drawSVG } from '../src/io/render'

it('keeps local formatting when typing in the middle of a title and retains emoji', () => {
  const start = titleRuns('产品定位🌿', undefined)
  const red = formatRuns(start, 0, 2, { 'fo:color': '#D12C43', 'fo:text-decoration': 'underline' })
  expect(red.map((t) => t.text)).toEqual(['产品', '定位🌿'])
  const revised = reviseRuns(red, '产品新定位🍎')
  expect(plainRuns(revised)).toBe('产品新定位🍎')
  const doc = newDoc(),
    root = doc.sheets[0].rootTopic
  root.title = plainRuns(red)
  root.attributedTitle = red
  const e = new Editor(doc)
  e.update((t) => setTitle(t, '产物定位🌿'))
  expect(e.node.attributedTitle).toMatchObject([{ text: '产物', 'fo:color': '#D12C43' }, { text: '定位🌿' }])
  e.history()
  expect(e.node.attributedTitle).toEqual(red)
  expect(formatRuns(red, 0, 2, null)).toEqual(start)
})
it('converts rich notes safely without injecting active content into the app', () => {
  const result = htmlNoteRuns(
    '<p>项目<b>名称</b></p><div><i>测试</i><img src="file://private" onerror="alert(1)"/><script>bad()</script></div>',
  )
  expect(plainRuns(result)).toBe('项目名称\n测试')
  expect(runStyle(result.find((v) => v.text === '名称')!).weight).toBe('bold')
  expect(richNote(result).realHTML?.content).not.toMatch(/onerror|script|img|file:/)
  const topic = newTopic('记录', { notes: richNote(result) })
  setNote(topic, '项目名称\n测试123')
  expect(noteOf(topic)).toBe('项目名称\n测试123')
  expect(runStyle(noteRuns(topic).find((v) => v.text === '名称')!).weight).toBe('bold')
  expect(plainRuns(noteRuns(topic))).toBe(noteOf(topic))
})
it('wraps rich titles, renders on-canvas notes and preserves both through file saves', () => {
  const doc = newDoc()
  const node = newTopic('重要计划和结果\n第二行', { customWidth: 91 })
  node.attributedTitle = formatRuns([{ text: node.title }], 0, 2, {
    'fo:font-size': '26pt',
    'fo:color': '#DA2C58',
    'fo:text-decoration': 'underline',
  })
  setNote(node, '关键字提示\n检查细节')
  node.notesDisplay = 'block'
  insert(doc.sheets[0].rootTopic, [node])
  const result = readXmind(writeXmind(doc), '富文本.xmind')
  const scene = layout(result.sheets[0])
  const box = scene.lookup.get(node.id)!
  expect(box.lines.length).toBeGreaterThan(2)
  expect(box.noteHeight).toBeGreaterThanOrEqual(40)
  expect(box.richLines![0][0].color).toBe('#DA2C58')
  expect(box.lines.join('')).toBe(node.title.replace('\n', ''))
  const svg = drawSVG(scene, {}).xml
  expect(svg).toContain('关键字提示')
  expect(svg).toContain('fill="#DA2C58"')
  expect(svg).toContain('text-decoration="underline"')
})
