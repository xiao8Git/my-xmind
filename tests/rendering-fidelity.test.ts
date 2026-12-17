import { it, expect, describe } from 'vitest'
import { readFileSync } from 'node:fs'
import { newDoc, newTopic, setStyle, setTitle, type Topic, type Sheet } from '../src/core/model'
import { insert, children } from '../src/core/tree'
import {
  topicNumbers,
  setBranchStyle,
  setTopicNumber,
  setNumbering,
  hasNumbering,
  extension,
  NUMBER,
} from '../src/core/extensions'
import { readXmind, writeXmind } from '../src/io/xmind'
import { checkedArchive } from '../src/io/compatibility'
import { decode, pack, unpack, utf8 } from '../src/io/archive'
import { layout } from '../src/view/layout'
import { curveHandles } from '../src/view/relations'
import { x2, y2 } from '../src/view/measure'
import { restoreAppearance } from '../src/io/differences'

const modern = (sheet: Sheet) => readXmind(pack({ 'content.json': utf8(JSON.stringify([sheet])) }), '新.xmind')
const sheet = (): Sheet => ({ id: 's', title: '布局', rootTopic: newTopic('布局') })
describe('主题、关系线与图片的实际位置', () => {
  it('查看器示例使用原生间距、颜色与字重', () => {
    const doc = readXmind(
      new Uint8Array(readFileSync('tests/fixtures/xmind-embed-viewer/test-1.xmind')),
      '样本.xmind',
    )
    const scene = layout(doc.sheets[0])
    const [root] = scene.nodes
    expect(root.look.fill.toLowerCase()).toBe('#f6212d')
    const nodes = scene.nodes.filter((n) => n.depth === 1)
    expect(nodes[0].look.fill.toLowerCase()).toBe('#eeeeee')
    expect(nodes[0].look.fontWeight).toBe(500)
    expect(scene.edges.some((e) => e.width === 4)).toBe(true)
    expect(Math.abs(nodes[0].x - x2(root))).toBeCloseTo(50, 1)
  })
  it('极坐标控制点按端点间距离和弧度偏转，直角坐标保持相对主题中心的位置', () => {
    const s = sheet()
    const a = newTopic('A', { position: { x: -200, y: 200 } }),
      b = newTopic('B', { position: { x: 200, y: 200 } })
    s.rootTopic.children = { detached: [a, b] }
    s.relationships = [
      {
        class: 'relationship',
        id: 'r',
        end1Id: a.id,
        end2Id: b.id,
        controlPoints: { 0: { angle: Math.PI / 2, amount: 0.5 }, 1: { angle: -Math.PI / 2, amount: 0.5 } },
      },
    ]
    const r = s.relationships[0]
    setStyle(r, {
      'arrow-begin-class': 'org.xmind.arrowShape.circle',
      'arrow-end-class': 'org.xmind.arrowShape.diamondOutline',
      'line-pattern': 'dot',
      'svg:fill-opacity': '35%',
    })
    const job = layout(s)
    const rel = job.relations[0]
    expect(rel.controls[0].x).toBeCloseTo(rel.start.x)
    expect(rel.controls[0].y - rel.start.y).toBeCloseTo((rel.controls[1].x - rel.start.x) / 2)
    expect(rel.controls[1].y).toBeCloseTo(rel.controls[0].y)
    expect(rel.style.arrowEnd).toBe('diamondOutline')
    expect(rel.style.arrowStart).toBe('circle')
    expect(rel.style.opacity).toBeCloseTo(0.35)
    expect(rel.style.dash).toBeTruthy()
    r.controlPoints = { 0: { x: 3, y: 26 }, 1: { x: 4, y: -28 } }
    const cart = layout(s).relations[0]
    expect(cart.controls[0]).toEqual({ x: cart.origins[0].x + 3, y: cart.origins[0].y + 26 })
    expect(cart.controls[1].y).toBe(cart.origins[1].y - 28)
  })
  it('手动拖动产生极坐标，保存两种格式后曲线控制点与预览一致', () => {
    const s = sheet()
    const a = newTopic('反馈', { position: { x: -312, y: 90 } })
    const b = newTopic('选书', { position: { x: 380, y: -30 } })
    s.rootTopic.children = { detached: [a, b] }
    s.relationships = [{ class: 'relationship', id: 'r', end1Id: a.id, end2Id: b.id }]
    const r = layout(s).relations[0]
    const wanted = [
      { x: -312, y: -206 },
      { x: 306, y: -234 },
    ]
    const handles = curveHandles(r.axis, wanted, r.origins)
    expect(handles[0]).toHaveProperty('angle')
    s.relationships[0].controlPoints = handles
    for (const classic of [false, true]) {
      const doc = readXmind(writeXmind(newDoc('曲线', s), { classic }), '曲线.xmind')
      const view = layout(doc.sheets[0]).relations[0]
      for (const [index, pt] of wanted.entries()) {
        expect(view.controls[index].x).toBeCloseTo(pt.x)
        expect(view.controls[index].y).toBeCloseTo(pt.y)
      }
    }
  })
  it('原生图文四向布局与标签保留在主题外，样式继承不覆盖子主题线色', () => {
    const s = sheet()
    setStyle(s.rootTopic, { 'line-width': '6pt', 'line-pattern': 'dash' })
    for (const align of ['left', 'right', 'top', 'bottom']) {
      const node = newTopic('正文', {
        image: { src: 'xap:a.png', width: 50, height: 50, align },
        labels: ['备注标签'],
      })
      setStyle(node, { 'line-color': '#238748' })
      insert(s.rootTopic, [node])
    }
    const view = layout(s)
    for (const t of children(s.rootTopic)) {
      const node = view.lookup.get(t.id)!
      const p = node.picture!
      expect(node.labels[0].y).toBeGreaterThan(node.h)
      if (t.image!.align === 'left') expect(x2(p)).toBeLessThan(node.textLeft)
      if (t.image!.align === 'right') expect(p.x).toBeGreaterThan(node.textLeft)
      if (t.image!.align === 'bottom') expect(p.y).toBeGreaterThan(node.textTop)
      if (t.image!.align === 'top') expect(y2(p)).toBeLessThan(node.textTop)
    }
    expect(view.edges.every((e) => e.line === '#238748' && e.width === 6 && e.dash)).toBe(true)
    for (const classic of [true, false]) {
      const updated = readXmind(writeXmind(newDoc('图文', s), { classic }), 'x.xmind')
      expect(children(updated.sheets[0].rootTopic).map((n) => n.image?.align)).toEqual([
        'left',
        'right',
        'top',
        'bottom',
      ])
    }
  })
  it('带单位的宽度、坐标与字符串数值以数字渲染，只改标题仍原样保留数据类型', () => {
    const s = sheet()
    const t = newTopic('保留')
    Object.assign(t, {
      customWidth: '123.50pt',
      position: { x: '-20.00', y: '15.3px' },
      image: { src: 'xap:pic', width: '110pt', height: '96px' },
    })
    insert(s.rootTopic, [t])
    const doc = modern(s),
      node = children(doc.sheets[0].rootTopic)[0]
    expect(node.customWidth).toBe(123.5)
    expect(node.position).toEqual({ x: -20, y: 15.3 })
    expect(node.image?.width).toBe(110)
    setTitle(node, '编辑')
    const bytes = checkedArchive(doc, false, s.id).bytes
    const text = decode(unpack(bytes)['content.json'])
    expect(text).toContain('"customWidth":"123.50pt"')
    expect(text).toContain('"x":"-20.00"')
    expect(text).toContain('"height":"96px"')
  })
})
function numbered() {
  const s = sheet()
  setBranchStyle(s.rootTopic, 'uppercase')
  for (const label of ['甲', '乙', '丙'])
    insert(s.rootTopic, [
      newTopic(label, { children: { attached: [newTopic('准备'), newTopic('讨论'), newTopic('复盘')] } }),
    ])
  const [a, b, c] = children(s.rootTopic)
  setBranchStyle(a, 'arabic')
  setBranchStyle(b, 'roman')
  b.numbering!.prependingNumbers = 'none'
  children(c).forEach((kid, i) => setTopicNumber(kid, 'lowercase', true, i === 1 ? 6 : undefined))
  return s
}
const names = (t: Topic) => [...topicNumbers(t).values()].map((v) => v.trim())
const expected = ['A.', 'A.1.', 'A.2.', 'A.3.', 'B.', 'I.', 'II.', 'III.', 'C.', 'C.a.', 'C.f.', 'C.g.']
describe('Xmind 编号', () => {
  it('分层编号支持原生父级格式、独立扩展样式与从零开始的固定索引', () => {
    const s = numbered()
    expect(names(s.rootTopic)).toEqual(expected)
    const custom = children(children(s.rootTopic)[2])[1]
    expect(extension(custom, NUMBER)?.content.fixedIndex).toBe(5)
    expect(layout(s).lookup.get(custom.id)?.numbering).toBe('C.f. ')
    const before = newTopic('之前')
    restoreAppearance(before, custom)
    expect(extension(before, NUMBER)).toEqual(extension(custom, NUMBER))
    setNumbering(s.rootTopic, false)
    expect(hasNumbering(s.rootTopic)).toBe(false)
  })
  for (const classic of [false, true])
    it((classic ? 'XML' : 'JSON') + ' 保存和编辑编号后仍可打开', () => {
      const doc = newDoc('序号', numbered())
      const opened = readXmind(writeXmind(doc, { classic }), '第一次.xmind')
      const s = opened.sheets[0]
      expect(names(s.rootTopic)).toEqual(expected)
      setBranchStyle(s.rootTopic, 'lowercase')
      const next = readXmind(checkedArchive(opened, classic, s.id).bytes, '第二次.xmind')
      expect(names(next.sheets[0].rootTopic).slice(0, 4)).toEqual(['a.', 'a.1.', 'a.2.', 'a.3.'])
    })
  it('未另行指定的后代沿用上级编号与格式', () => {
    const family = numbered()
    const first = children(family.rootTopic)[0]
    delete first.numbering
    insert(children(first)[0], [newTopic('第三级')])
    expect(names(family.rootTopic).slice(0, 5)).toEqual(['A.', 'A.A.', 'A.A.A.', 'A.B.', 'A.C.'])
  })
})
