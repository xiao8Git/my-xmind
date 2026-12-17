import { describe, it, expect } from 'vitest'
import { type Mark, hitMark, markBox, shifted, startSketch, sketchEdit, page } from '../src/core/sketch'
const box: Mark = {
  kind: 'box',
  color: '#001345',
  size: 5,
  points: [
    { x: 300, y: 250 },
    { x: 80, y: 50 },
  ],
}
const text: Mark = { kind: 'text', color: '#001345', size: 36, points: [{ x: 100, y: 110 }], text: '读书会' }
describe('可编辑草图', () => {
  it('命中图形边缘、箭头、自由笔画与文字，允许在框内书写', () => {
    const list = [box, text]
    expect(markBox(box)).toEqual({ x: 80, y: 50, w: 220, h: 200 })
    expect(hitMark(list, { x: 100, y: 119 })).toBe(1)
    expect(hitMark(list, { x: 290, y: 148 })).toBe(0)
    expect(hitMark(list, { x: 163, y: 183 })).toBe(-1)
    expect(hitMark([{ ...box, kind: 'oval' }], { x: 190, y: 50 })).toBe(0)
    expect(hitMark([{ ...box, kind: 'arrow' }], { x: 190, y: 150 })).toBe(0)
    expect(hitMark([{ ...box, kind: 'pen' }], { x: 85, y: 50 })).toBe(0)
  })
  it('拖动被限制在画板内，不改变笔画；撤销及重做独立于原导图', () => {
    const first = startSketch([box, text])
    const v = shifted(box, { x: 5000, y: -1000 })
    expect(markBox(v)).toEqual({ x: page.w - 220, y: 0, w: 220, h: 200 })
    const next = sketchEdit(first, [v, text])
    const undo = sketchEdit(next, 'undo')
    expect(undo.now).toEqual([box, text])
    expect(sketchEdit(undo, 'redo').now).toEqual([v, text])
    expect(sketchEdit(undo, [text]).redo).toHaveLength(0)
    expect(first.now[0].points[0].x).toBe(300)
  })
})

import { sketchOutline, applySketch, sketchDirection } from '../src/core/sketchMap'
import { proposalTree } from '../src/io/proposals'
import { newDoc, newSheet, structures } from '../src/core/model'
import { checkedArchive } from '../src/io/compatibility'
import { readXmind } from '../src/io/xmind'
import { layout } from '../src/view/layout'
import { cx, cy } from '../src/view/measure'
const shape = (x: number, y: number, name: string, color: string): Mark[] => [
  {
    kind: 'box',
    color,
    size: 5,
    points: [
      { x, y },
      { x: x + 250, y: y + 150 },
    ],
  },
  { kind: 'text', text: name, color, size: 36, points: [{ x: x + 26, y: y + 50 }] },
]
const arrow = (x: number, y: number, x2: number, y2: number): Mark => ({
  kind: 'arrow',
  size: 5,
  color: '#226688',
  points: [
    { x, y },
    { x: x2, y: y2 },
  ],
})
const drawing = [
  ...shape(50, 300, '春季活动', '#ee5522'),
  ...shape(580, 100, '动员', '#2255FF'),
  ...shape(580, 500, '现场', '#007755'),
  ...shape(1050, 100, '邀请', '#bb5599'),
  arrow(300, 375, 580, 175),
  arrow(300, 375, 580, 575),
  arrow(830, 175, 1050, 175),
]
it('由草图连线还原树结构，识别不清时保留给用户审阅', () => {
  expect(sketchOutline(drawing)).toBe('# 春季活动\n- 动员\n  - 邀请\n- 现场')
  for (const extra of [
    arrow(300, 375, 1050, 175),
    { ...box, kind: 'pen' as const },
    { ...text, text: '春季活动' },
    box,
  ]) {
    expect(sketchOutline([...drawing, extra])).toBeUndefined()
  }
  expect(sketchOutline(drawing.slice(0, -1))).toBeUndefined()
})
it.each([true, false])('按草图保留主题相对位置、线色、边框和文字，旧版 %s', (classic) => {
  const root = proposalTree(sketchOutline(drawing)!, 'map', '图').root
  const direction = sketchDirection(root, drawing)!
  expect(direction).toBe('right')
  const s = newSheet('草图')
  root.structureClass = structures[direction][1]
  s.rootTopic = root
  applySketch(s, drawing)
  const file = checkedArchive(newDoc('草图', s), classic, s.id)
  const result = readXmind(file.bytes, '草图.xmind').sheets[0]
  expect(result.topicPositioning).toBe('free')
  const scene = layout(result)
  const target = scene.nodes.find((n) => n.node.title === '邀请')!
  expect(cx(target) - cx(scene.nodes[0])).toBeCloseTo(550, 0)
  expect(cy(target) - cy(scene.nodes[0])).toBeCloseTo(-110, 0)
  expect(target.look.border.toLowerCase()).toBe('#bb5599')
  expect(target.look.line.toLowerCase()).toBe('#226688')
})
