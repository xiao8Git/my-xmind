import { expect, it, describe } from 'vitest'
import { readFileSync } from 'node:fs'
import { readXmind, writeXmind } from '../src/io/xmind'
import { unpack, decode } from '../src/io/archive'
import { verifyBook, inspectBook } from '../src/io/compatibility'
import { sameBytes } from '../src/io/preserve'
import { layout } from '../src/view/layout'
import { copy, setNote, setStyle, setTitle } from '../src/core/model'
import { children, cloneSheet } from '../src/core/tree'
import { noteRuns } from '../src/core/rich'
import { rightNumber } from '../src/core/extensions'

const sample = (name = 'xmind_native_elements') =>
  new Uint8Array(readFileSync('tests/fixtures/xmind-sdk-xml/' + name + '.xmind'))
const source = () => readXmind(sample(), '样本.xmind')
describe('XMind 8 实际工作簿', () => {
  for (const name of ['xmind_native_elements', 'xmind_file_structure', 'demo']) {
    it(name + ' 不编辑时原样保留，修改标题只改变 content.xml', () => {
      const file = sample(name),
        doc = readXmind(file, '外部导图.xmind')
      expect(doc.source).toBe('classic')
      expect(sameBytes(writeXmind(doc), file)).toBe(true)
      const original = unpack(file)
      setTitle(doc.sheets[0].rootTopic, '小结甲乙')
      const output = writeXmind(doc)
      const parts = unpack(output)
      expect(Object.keys(parts).filter((k) => !sameBytes(parts[k], original[k]))).toEqual(['content.xml'])
      expect(decode(parts['content.xml'])).toContain('小结甲乙')
      verifyBook(doc, output)
    })
  }
  it('读取主题、手动坐标、带文字样式的备注、图标图片与概要', () => {
    const doc = source(),
      sheet = doc.sheets[0],
      root = sheet.rootTopic,
      scene = layout(sheet)
    expect(rightNumber(root)).toBe(5)
    expect(root.children?.detached?.[0].position).toEqual({ x: 62, y: 344 })
    expect(scene.nodes[0].look).toMatchObject({
      border: '#558ED5',
      stroke: 5,
      text: '#376092',
      fill: '#DCE6F2',
      branch: 'rounded',
    })
    expect(scene.lookup.get(children(root)[0].id)?.look.stroke).toBe(2)
    expect(scene.frames[0].style).toMatchObject({ opacity: 0.2, width: 3, line: '#77933C' })
    expect(scene.edges.find((e) => e.kind === 'summary')).toMatchObject({ width: 5, shape: 'square' })
    const note = children(root)[2]
    expect(noteRuns(note)).toMatchObject([
      { text: '备注' },
      { text: 'demo', 'fo:font-weight': 'bold', 'fo:font-style': 'italic' },
    ])
    expect(inspectBook(doc).issueCount).toBe(0)
  })
  it('移动带 svg 坐标的主题保留共享主题样式、历史修订、批注、图像和所有文字样式引用', () => {
    const doc = source(),
      root = doc.sheets[0].rootTopic
    root.children!.detached![0].position = { x: -125, y: 369 }
    const bytes = writeXmind(doc)
    const updated = unpack(bytes),
      old = unpack(sample())
    expect(Object.keys(updated).filter((key) => !sameBytes(old[key], updated[key]))).toEqual(['content.xml'])
    const content = decode(updated['content.xml'])
    expect(content).toContain('svg:x="-125"')
    expect(content).toContain('svg:y="369"')
    expect(content).toContain('style-id="38air3g48jn260tsuirmfqa6j7"')
    expect(content).toContain('theme="5shq7mh0n4uju3rd5prkm766bs"')
    verifyBook(doc, bytes)
  })
  it('编辑富文本备注和其他分支的颜色，单独保存新文字样式', () => {
    const doc = source(),
      root = doc.sheets[0].rootTopic
    setStyle(children(root)[0], { 'svg:fill': '#3377AF' })
    setNote(children(root)[2], '备注demo！')
    const bytes = writeXmind(doc)
    const topics = children(readXmind(bytes, '重开.xmind').sheets[0].rootTopic)
    expect(noteRuns(topics[2])[1]).toMatchObject({
      text: 'demo！',
      'fo:font-style': 'italic',
      'fo:font-weight': 'bold',
    })
    expect(topics[0].style?.properties['svg:fill']).toEqual('#3377AF')
    expect(topics[1].style).toBeUndefined()
    verifyBook(doc, bytes)
  })
  it('复制画布可保留共享主题样式', () => {
    const doc = source()
    doc.sheets.push(cloneSheet(doc.sheets[0]))
    const bytes = writeXmind(doc)
    const sheets = readXmind(bytes, '多页.xmind').sheets
    const a = layout(sheets[0]),
      b = layout(sheets[1])
    expect(copy(b.nodes[0].look)).toEqual(a.nodes[0].look)
    verifyBook(doc, bytes)
  })
})
