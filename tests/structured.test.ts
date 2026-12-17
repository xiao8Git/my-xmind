import { expect, it } from 'vitest'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { layout } from '../src/view/layout'
import { cx, cy, intersects } from '../src/view/measure'
import { newSheet, newTopic, structures, structureOf, type Structure } from '../src/core/model'
import { readXmind } from '../src/io/xmind'
import { drawSVG } from '../src/io/render'
function sample(kind: Structure) {
  const s = newSheet('试验', '阶段', kind)
  const nodes = ['甲', '乙', '丙'].map((name) =>
    newTopic(name, { children: { attached: ['一', '二', '三'].map((v) => newTopic(name + v)) } }),
  )
  s.rootTopic.children = { attached: nodes }
  const scene = layout(s)
  const [root] = scene.nodes
  const main = nodes.map((t) => scene.lookup.get(t.id)!)
  const items = nodes.map((t) => t.children!.attached!.map((n) => scene.lookup.get(n.id)!))
  return { s, scene, root, main, items }
}
it('时间轴的阶段在轴线上，子主题从上下两侧分出', () => {
  const { root, main, items } = sample('timeline')
  expect(main.every((m) => cy(m) === cy(root))).toBe(true)
  expect(cx(main[0])).toBeGreaterThan(cx(root))
  expect(items[0].every((c) => cy(c) < cy(root))).toBe(true)
  expect(items[1].every((c) => cy(c) > cy(root))).toBe(true)
  expect(items[0].map((c) => c.y)).toEqual(items[0].map((c) => c.y).sort((a, b) => a - b))
})
it('行矩阵与列矩阵的标题方向相反，网格连续连接，树型表格按层级对齐', () => {
  const row = sample('matrix'),
    col = sample('matrixColumn'),
    grid = sample('grid'),
    table = sample('table')
  expect(row.main.every((c) => cx(c) === cx(row.main[0]))).toBe(true)
  expect(col.main.every((c) => cy(c) === cy(col.main[0]))).toBe(true)
  expect(row.scene.edges).toHaveLength(0)
  expect(col.scene.edges).toHaveLength(0)
  expect(grid.scene.frames).toHaveLength(3)
  const [first, second, third] = grid.scene.frames
  expect(first.x + first.w).toBe(second.x)
  expect(first.y + first.h).toBe(third.y)
  expect(table.scene.frames).toHaveLength(table.scene.nodes.length)
  expect(table.items.flat().every((c) => cx(c) === cx(table.items[0][0]))).toBe(true)
  expect(cx(table.items[0][0])).toBeGreaterThan(cx(table.main[0]))
  expect(cx(table.main[0])).toBeGreaterThan(cx(table.root))
})
it('左树、左括号与右鱼骨方向贯穿子分支，保留旧版逻辑图标识', () => {
  for (const kind of ['treeLeft', 'braceLeft', 'fishRight'] as const) {
    const { root, main, items, s } = sample(kind)
    expect(s.rootTopic.structureClass).toBe(structures[kind][1])
    expect(main.every((c) => cx(c) < cx(root))).toBe(true)
    for (const group of items) for (const item of group) expect(cx(item)).toBeLessThan(cx(root))
  }
  expect(structureOf(newTopic('旧逻辑', { structureClass: 'org.xmind.ui.logic-chart.left' }))).toBe('left')
})
if (process.env.ZHITU_LAYOUT_FIXTURES === '1')
  it('导出本机结构对照样本', () => {
    const dir = '.cache/fixtures/'
    for (const name of readdirSync(dir).filter((c) => /^枝图.*方向\.xmind$/.test(c))) {
      const doc = readXmind(new Uint8Array(readFileSync(dir + name)), name)
      const scene = layout(doc.sheets[0])
      const { xml } = drawSVG(scene, doc.assets)
      writeFileSync(dir + name.replace('.xmind', '-zhitu.svg'), xml)
      for (const [i, n] of scene.nodes.entries())
        for (const m of scene.nodes.slice(i + 1))
          expect(intersects(n, m), name + ' ' + n.node.title + ' ' + m.node.title).toBe(false)
    }
  })
