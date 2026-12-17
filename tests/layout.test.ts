import { test, expect } from 'vitest'
import { fromTemplate } from '../src/core/templates'
import { type Structure, structures, newTopic } from '../src/core/model'
import { children, indexTree, addGroup, insert } from '../src/core/tree'
import { layout, strokePath } from '../src/view/layout'
import { intersects } from '../src/view/measure'

for (const key of Object.keys(structures) as Structure[])
  test('non-overlapping nodes in ' + key, () => {
    const sheet = fromTemplate(1, key).sheets[0]
    const main = children(sheet.rootTopic)
    main[1].title = '一段换行测试文本。Long English title with a few different lengths.\n思维导图'
    insert(children(main[1])[0], [newTopic('😄'), newTopic('另一个分支')])
    const scene = layout(sheet)
    expect(scene.nodes).toHaveLength(indexTree(sheet.rootTopic).size)
    for (const edge of scene.edges) expect(strokePath(edge)).not.toMatch(/NaN|undefined|Infinity/)
    for (const [i, a] of scene.nodes.entries())
      for (const b of scene.nodes.slice(i + 1)) {
        expect(intersects(a, b), a.node.title + ' / ' + b.node.title).toBe(false)
      }
  })
test('folding hides only descendants, annotations count in bounds', () => {
  const sheet = fromTemplate(1).sheets[0]
  const main = children(sheet.rootTopic)
  main[0].branch = 'folded'
  addGroup(sheet, [main[1].id, main[2].id], 'summary', '准备就绪')
  addGroup(sheet, [main[1].id], 'boundary', '执行')
  const scene = layout(sheet)
  expect(scene.nodes).toHaveLength(23)
  expect(scene.frames[0].header).toBe('执行')
  expect(scene.nodes.some((t) => t.node.title === '准备就绪')).toBe(true)
})

test('task progress, dates and owners fit all layouts and are present in the exported SVG', async () => {
  const { drawSVG } = await import('../src/io/render')
  for (const key of Object.keys(structures) as Structure[]) {
    const {
      sheets: [sheet],
    } = fromTemplate(1, key)
    const topic = children(children(sheet.rootTopic)[0])[0]
    topic.zt = { task: { owner: '研发组', progress: 43, start: '2026-12-31', due: '2027-01-02' } }
    topic.notesDisplay = 'block'
    topic.labels = ['跨年项目']
    const compact = layout(sheet).lookup.get(topic.id)!
    expect(compact.taskInfo).toBeUndefined()
    sheet.zt!.showTasks = true
    const scene = layout(sheet)
    const detail = scene.lookup.get(topic.id)!
    expect(detail.taskInfo?.caption).toContain('研发组')
    expect(detail.h).toBeGreaterThan(compact.h)
    for (const [i, a] of scene.nodes.entries())
      for (const b of scene.nodes.slice(i + 1)) {
        expect(intersects(a, b), key + ' ' + a.node.title + ' / ' + b.node.title).toBe(false)
      }
    if (key === 'mind') {
      const svg = drawSVG(scene, {}).xml
      expect(svg).toContain('研发组')
      expect(svg).toContain('2026-12-31 – 2027-01-02')
      expect(svg).toContain('43%')
    }
  }
})
