import { it, expect } from 'vitest'
import { Editor } from '../src/core/editor'
import { children, insert } from '../src/core/tree'
import { newDoc, newTopic, copy } from '../src/core/model'

it('keeps viewer navigation independent without emitting shared edits', () => {
  const d = newDoc('邀请')
  const root = d.sheets[0].rootTopic
  const child = newTopic('查看内容')
  insert(root, [child])
  root.branch = 'folded'
  const e = new Editor()
  e.open(d, undefined, undefined, true)
  let count = 0
  e.watch(() => count++)
  e.jump(child.id)
  expect(e.sheet.rootTopic.branch).toBeUndefined()
  expect(root.branch).toBe('folded')
  expect(e.get().history).toBe(0)
  expect(count).toBe(0)
  e.fold(root.id)
  expect(e.sheet.rootTopic.branch).toBe('folded')
  e.collapseTo(100)
  const changed = copy(d)
  children(changed.sheets[0].rootTopic)[0].title = '远程更新'
  e.remote(changed)
  expect(e.sheet.rootTopic.branch).toBeUndefined()
  expect(e.index.get(child.id)?.node.title).toBe('远程更新')
  expect(count).toBe(1)
  expect(
    e.update((t) => {
      t.title = '写入'
    }),
  ).toBe(false)
  expect(e.sheet.rootTopic.title).toBe(root.title)
})
it('removes unreferenced resources but leaves shared and opaque files intact, including on undo', () => {
  const doc = newDoc()
  const root = doc.sheets[0].rootTopic
  const link = 'xap:resources/p.png'
  const a = newTopic('图片', { image: { src: link } }),
    b = newTopic('附件', { href: link })
  insert(root, [a, b])
  doc.assets = { 'resources/p.png': new Uint8Array([22]), 'data/external.json': new Uint8Array([12]) }
  const editor = new Editor(doc)
  editor.select([a.id])
  editor.delete()
  expect(Object.keys(editor.get().doc.assets)).toHaveLength(2)
  editor.select([b.id])
  editor.delete()
  expect(Object.keys(editor.get().doc.assets)).toEqual(['data/external.json'])
  editor.history()
  expect(editor.get().doc.assets['resources/p.png']).toEqual(new Uint8Array([22]))
})
