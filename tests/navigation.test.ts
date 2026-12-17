import { it, expect } from 'vitest'
import { matching, filterOptions } from '../src/core/filter'
import { newDoc, newSheet, newTopic, setNote } from '../src/core/model'
import { insert, children } from '../src/core/tree'
import { Editor } from '../src/core/editor'
import { layout } from '../src/view/layout'
import { center } from '../src/view/measure'
import { readXmind, writeXmind } from '../src/io/xmind'
it('keeps free positions and connectors when saving and reopening the book', () => {
  const doc = newDoc(),
    sheet = doc.sheets[0]
  const parent = newTopic('项目'),
    kid = newTopic('项目 / 1')
  insert(sheet.rootTopic, [parent])
  insert(parent, [kid])
  const e = new Editor(doc)
  e.freeLayout(true)
  e.update(
    (t) => {
      t.position = { x: -321, y: 288 }
    },
    [parent.id],
  )
  e.update(
    (t) => {
      t.position = { x: -200, y: 70 }
    },
    [kid.id],
  )
  const scene = layout(readXmind(writeXmind(e.get().doc), 'free.xmind').sheets[0])
  expect(center(scene.lookup.get(parent.id)!)).toEqual({ x: -321, y: 288 })
  expect(center(scene.lookup.get(kid.id)!)).toEqual({ x: -521, y: 358 })
  expect(scene.edges).toHaveLength(2)
  e.freeLayout(false)
  expect(center(layout(e.sheet).lookup.get(parent.id)!)).not.toEqual({ x: -321, y: 288 })
  e.freeLayout(true, true)
  expect(e.index.get(kid.id)?.node.position).toBeUndefined()
})
it('moves a tree to the free topic layer and back, keeping cross-links and children', () => {
  const doc = newDoc(),
    s = doc.sheets[0]
  const a = newTopic('A'),
    b = newTopic('B'),
    c = newTopic('C')
  insert(s.rootTopic, [a, b])
  insert(a, [c])
  s.relationships = [{ class: 'relationship', id: 'link', end1Id: c.id, end2Id: b.id }]
  const e = new Editor(doc)
  e.float(
    new Map([
      [a.id, { x: 345, y: -123 }],
      [c.id, { x: 600, y: 72 }],
    ]),
  )
  expect(e.sheet.rootTopic.children?.detached).toHaveLength(1)
  expect(e.index.get(c.id)?.parent?.id).toBe(a.id)
  expect(e.sheet.relationships).toHaveLength(1)
  e.move([a.id], b.id, 'child')
  expect(e.index.get(a.id)?.node.position).toBeUndefined()
  expect(e.index.get(a.id)?.parent?.id).toBe(b.id)
  e.history()
  expect(e.index.get(a.id)?.group).toBe('detached')
  e.history()
  expect(children(e.sheet.rootTopic)).toHaveLength(2)
})
it('intersects status, owner, label and marker filters and replaces only matching text', () => {
  const doc = newDoc()
  const a = newTopic('test', {
    zt: { task: { owner: '刘', progress: 25 } },
    labels: ['review'],
    markers: [{ markerId: 'priority-2' }],
  })
  const b = newTopic('test', { zt: { task: { owner: '杨', progress: 100 } } })
  setNote(a, 'Test 1')
  insert(doc.sheets[0].rootTopic, [a, b])
  doc.sheets.push(newSheet('计划表', 'test'))
  expect(filterOptions(doc.sheets).owners).toHaveLength(2)
  expect(matching(a, 'EST', { mode: 'todo', label: 'review', marker: 'priority-2', owner: '刘' })).toBe(true)
  expect(matching(b, 'test', { mode: 'todo' })).toBe(false)
  const e = new Editor(doc)
  e.replaceText('test', '项目', true, new Set([a.id]))
  expect(e.index.get(a.id)?.node.title).toBe('项目')
  expect(e.index.get(a.id)?.node.notes?.plain?.content).toBe('项目 1\n')
  expect(e.index.get(b.id)?.node.title).toBe('test')
  expect(e.get().doc.sheets[1].rootTopic.title).toBe('test')
})
it('honors Xmind asymmetric layouts and keeps whole-topic boundaries even when folded', () => {
  const doc = newDoc(),
    root = doc.sheets[0].rootTopic
  root.structureClass = 'org.xmind.ui.map.unbalanced'
  root.extensions = [{ provider: root.structureClass, content: [{ name: 'right-number', content: '1' }] }]
  insert(
    root,
    ['一', '二', '三', '四', '五'].map((title) => newTopic(title)),
  )
  root.boundaries = [{ id: 'outer', class: 'boundary', range: 'master' }]
  for (const classic of [false, true]) {
    const sheet = readXmind(writeXmind(doc, { classic }), '两侧.xmind').sheets[0]
    const scene = layout(sheet)
    expect(scene.nodes.filter((t) => t.depth === 1 && t.side === 'right')).toHaveLength(1)
    expect(scene.frames[0].w).toBeGreaterThan(scene.nodes[0].w)
    insert(sheet.rootTopic, [newTopic('新节点')])
    expect(sheet.rootTopic.boundaries?.[0].range).toBe('master')
    sheet.rootTopic.branch = 'folded'
    expect(layout(sheet).frames).toHaveLength(1)
  }
})
