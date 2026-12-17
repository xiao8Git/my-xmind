import { describe, it, expect } from 'vitest'
import { newDoc, newTopic } from '../src/core/model'
import { insert, indexTree } from '../src/core/tree'
import { day, taskRows } from '../src/core/tasks'
import { scheduleByDependencies, wouldCycle, blockedTasks } from '../src/core/schedule'
import { readXmind, writeXmind } from '../src/io/xmind'
import { Editor } from '../src/core/editor'
import { intersects, x2, y2 } from '../src/view/measure'
import { layout } from '../src/view/layout'

describe('排期和布局', () => {
  it('保留完成项并按依赖跨过周末及年界', () => {
    const doc = newDoc()
    const sheet = doc.sheets[0]
    const done = newTopic('设计', { zt: { task: { progress: 100, start: '2027-01-01', due: '2027-01-01' } } })
    const talk = newTopic('讨论', {
      zt: { task: { dependsOn: [done.id], start: '2026-12-30', due: '2026-12-31' } },
    })
    const ship = newTopic('发布', { zt: { task: { dependsOn: [talk.id], milestone: true } } })
    insert(sheet.rootTopic, [ship, talk, done])
    const rows = taskRows(sheet, false)
    expect(blockedTasks(rows)).toEqual(new Set([ship.id]))
    const plan = scheduleByDependencies(rows, true, day('2026-12-30'))
    expect(plan.cycle).toBe(false)
    expect(plan.changes.map((t) => [t.name, t.start, t.due])).toEqual([
      ['讨论', '2027-01-04', '2027-01-05'],
      ['发布', '2027-01-06', '2027-01-06'],
    ])
    expect(scheduleByDependencies(rows, false, day('2026-12-30')).changes[0].start).toBe('2027-01-02')
    expect(wouldCycle(indexTree(sheet.rootTopic), done.id, ship.id)).toBe(true)
    done.zt!.task!.dependsOn = [ship.id]
    expect(scheduleByDependencies(rows, true).cycle).toBe(true)
  })
  it('里程碑工期恒为一天', () => {
    const e = new Editor(newDoc())
    e.setTask({ start: '2026-05-01', due: '2026-05-04' })
    e.setTask({ milestone: true })
    expect(e.node.zt?.task?.start).toBe('2026-05-04')
    e.setTask({ due: '2026-05-26' })
    expect(e.node.zt?.task?.start).toBe('2026-05-26')
    const doc = readXmind(writeXmind(e.get().doc), 'jobs.xmind')
    expect(doc.sheets[0].rootTopic.zt?.task?.milestone).toBe(true)
  })
  it('避开相邻主题，导出范围包含手动调整的大弧线', () => {
    const sheet = newDoc().sheets[0]
    const a = newTopic('甲'),
      b = newTopic('乙'),
      c = newTopic('丙')
    insert(sheet.rootTopic, [a, b, c])
    sheet.relationships = [{ id: 'r', class: 'relationship', title: '相关事项', end1Id: a.id, end2Id: c.id }]
    const scene = layout(sheet)
    expect(scene.nodes.some((n) => intersects(n, scene.relations[0].label))).toBe(false)
    sheet.relationships[0].controlPoints = { 0: { x: 900, y: 600 }, 1: { x: 900, y: 600 } }
    const edit = layout(sheet)
    expect(x2(edit.bounds)).toBeGreaterThan(x2(scene.bounds))
    expect(y2(edit.bounds)).toBeGreaterThan(y2(scene.bounds))
  })
})
