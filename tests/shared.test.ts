import { describe, expect, it } from 'vitest'
import { SharedBook } from '../src/live/shared'
import { newDoc, newTopic, newSheet, setNote, noteOf } from '../src/core/model'
import { children, insert, moveTopics, indexTree } from '../src/core/tree'
import { fromTemplate } from '../src/core/templates'

function pair() {
  const seed = newDoc('协作示例')
  const root = seed.sheets[0].rootTopic
  insert(root, [newTopic('甲'), newTopic('乙'), newTopic('丙')])
  const a = new SharedBook(seed),
    b = new SharedBook()
  const recordsA: Uint8Array[] = [],
    recordsB: Uint8Array[] = []
  a.onUpdate = (d) => recordsA.push(d)
  b.onUpdate = (d) => recordsB.push(d)
  const local = a.read(),
    remote = b.apply([a.snapshot()])
  const r1 = local.sheets[0].rootTopic,
    r2 = remote.sheets[0].rootTopic
  function sync() {
    const one = a.apply(recordsB.splice(0))
    const two = b.apply(recordsA.splice(0))
    expect(one).toEqual(two)
    return one.sheets[0].rootTopic
  }
  return { a, b, local, remote, r1, r2, sync, recordsA }
}
describe('多人编辑的文档同步', () => {
  it('完整还原画布、资源、未知字段和任务', () => {
    const book = fromTemplate(1)
    book.sheets.push(newSheet('会议室'))
    book.sheets[0].rootTopic.someExtension = { options: ['a', 'b'] }
    book.assets['resources/b.dat'] = new Uint8Array([34, 255, 12])
    const a = new SharedBook(book),
      b = new SharedBook()
    expect(b.apply([a.snapshot()])).toEqual(book)
    const v = a.vector()
    const next = b.read()
    next.name = '修改文档名'
    delete next.assets['resources/b.dat']
    b.write(next)
    expect(a.apply([b.delta(v)])).toEqual(next)
  })
  it('两人同时插入同位置的分支、修改不同字段，同步后撤销只撤自己的操作', () => {
    const { a, b, r1, r2, local, remote, sync } = pair()
    insert(r1, [newTopic('A')], 1)
    insert(r2, [newTopic('B')], 1)
    r1.title = '文档标题'
    setNote(r2, '另一人的备注')
    a.write(local)
    b.write(remote)
    const result = sync()
    expect(children(result)).toHaveLength(5)
    expect(result.title).toBe('文档标题')
    expect(noteOf(result)).toBe('另一人的备注')
    a.history(false)
    const undone = sync()
    expect(children(undone).map((t) => t.title)).toEqual(['甲', 'B', '乙', '丙'])
    expect(noteOf(undone)).toBe('另一人的备注')
    a.history(true)
    expect(sync()).toEqual(result)
  })
  it('合并两端的标题编辑和新评论，保持 emoji 完整', () => {
    const { a, b, r1, r2, local, remote, sync } = pair()
    r1.title = '😊' + r1.title
    r2.title += '🌍'
    r1.comments = [{ id: 'a', content: '评论1', author: '甲' }]
    r2.comments = [{ id: 'b', content: '评论2', author: '乙' }]
    a.write(local)
    b.write(remote)
    const result = sync()
    expect(result.title).toBe('😊中心主题🌍')
    expect(result.comments).toHaveLength(2)
    a.history(false)
    const after = sync()
    expect(after.title).toBe('中心主题🌍')
    expect(after.comments).toEqual(r2.comments)
  })
  it('同一分支并发移动后只出现一次，且保留所有主题', () => {
    const { a, b, r1, local, remote, sync } = pair()
    const [a1, b1, c1] = children(r1).map((n) => n.id)
    moveTopics(local.sheets[0], [c1], a1, 'child')
    moveTopics(remote.sheets[0], [c1], b1, 'child')
    a.write(local)
    b.write(remote)
    const result = sync()
    expect(indexTree(result).size).toBe(4)
    expect(children(result).flatMap((n) => children(n))).toHaveLength(1)
  })
  it('互相移动造成循环时保留成自由主题，其他分支正常', () => {
    const { a, b, r1, local, remote, sync } = pair()
    const [a1, b1] = children(r1).map((n) => n.id)
    moveTopics(local.sheets[0], [a1], b1, 'child')
    moveTopics(remote.sheets[0], [b1], a1, 'child')
    a.write(local)
    b.write(remote)
    const result = sync()
    expect(indexTree(result).size).toBe(4)
    expect(result.children?.detached).toHaveLength(1)
  })
  it('单主题连续输入与添加合并为一次撤销，重复包无副作用', () => {
    const { a, b, r1, local, recordsA } = pair()
    const added = newTopic('子主题')
    insert(r1, [added])
    a.write(local)
    added.title = '整理材料'
    a.write(local, true)
    expect(b.apply([...recordsA, ...recordsA])).toEqual(local)
    expect(children(a.history(false).sheets[0].rootTopic)).toHaveLength(3)
    expect(a.history(true)).toEqual(local)
  })
})

it('ignores the local echo but consumes an edit from someone else', () => {
  const { a, b, r1, r2, local, remote, recordsA } = pair()
  r1.title = '已发送'
  a.write(local)
  expect(a.applyIfChanged(recordsA)).toBeUndefined()
  const messages: Uint8Array[] = []
  b.onUpdate = (data) => messages.push(data)
  setNote(r2, '远端备注')
  b.write(remote)
  const changed = a.applyIfChanged([...recordsA, ...messages])!
  expect(noteOf(changed.sheets[0].rootTopic)).toBe('远端备注')
  expect(a.applyIfChanged(messages)).toBeUndefined()
})
