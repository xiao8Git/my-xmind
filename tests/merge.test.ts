import { describe, it, expect } from 'vitest'
import { Editor } from '../src/core/editor'
import { newDoc, newTopic, newSheet } from '../src/core/model'
import { children, insert, addGroup, indexTree } from '../src/core/tree'
import { referencedAssets } from '../src/core/combine'
import { fileBytes } from '../src/io/assets'
import { writeXmind, readXmind } from '../src/io/xmind'

function source() {
  const doc = newDoc('A', newSheet('重点', '读书'))
  const s = doc.sheets[0]
  const other = newSheet('其他', '活动')
  doc.sheets.push(other)
  doc.assets['resources/a.png'] = new Uint8Array([1, 2])
  doc.assets['resources/b.txt'] = new Uint8Array([3, 4])
  doc.assets['resources/other.txt'] = new Uint8Array([6, 6])
  const topic = newTopic('测试', { image: { src: 'xap:resources/a.png' }, href: 'xmind:#' + other.id })
  const sibling = newTopic('附件', {
    href: 'xap:resources/b.txt',
    zt: { attachmentName: '附录.txt', task: { dependsOn: [topic.id] } },
  })
  other.rootTopic.href = 'xmind:#' + sibling.id
  insert(s.rootTopic, [topic, sibling])
  addGroup(s, [topic.id, sibling.id], 'summary', '总结')
  s.relationships = [{ class: 'relationship', id: 'rel', end1Id: topic.id, end2Id: sibling.id }]
  return doc
}
describe('合并、复制与撤销', () => {
  it('合并时重新定位内部链接、关系、概要、依赖和同名资源，不覆盖原文件', () => {
    const book = source()
    const target = newDoc('B', newSheet('重点'))
    target.assets['resources/a.png'] = new Uint8Array([5, 6])
    const e = new Editor(target)
    e.merge([book])
    const out = readXmind(writeXmind(e.get().doc), '合并.xmind')
    expect(out.sheets.map((s) => s.title)).toEqual(['重点', '重点 (2)', '其他'])
    const [, sheet, other] = out.sheets
    const [a, b] = children(sheet.rootTopic)
    expect(a.href).toBe('xmind:#' + other.id)
    expect(other.rootTopic.href).toBe('xmind:#' + b.id)
    expect(b.zt?.task?.dependsOn).toEqual([a.id])
    expect(sheet.relationships?.[0].end1Id).toBe(a.id)
    expect(indexTree(sheet.rootTopic).has(sheet.rootTopic.summaries![0].topicId!)).toBe(true)
    expect(fileBytes(a.image!.src, out.assets)).toEqual(book.assets['resources/a.png'])
    expect(out.assets['resources/a.png']).toEqual(target.assets['resources/a.png'])
    expect(out.assets['resources/other.txt']).toBeUndefined()
    e.history()
    expect(e.get().doc).toEqual(target)
  })
  it('合并为主题后，指向画布的链接落到对应中心主题', () => {
    const e = new Editor(newDoc())
    e.merge([source()], false)
    const [a, b] = children(e.node === e.sheet.rootTopic ? e.node : e.sheet.rootTopic)
    expect(children(a)[0].href).toBe('xmind:#' + b.id)
    expect(e.sheet.relationships).toHaveLength(1)
  })
  it('复制分支时不会把文档的其他附件带出', () => {
    const e = new Editor(source())
    e.select([children(e.sheet.rootTopic)[1].id])
    e.copy()
    e.open(newDoc())
    e.endEdit()
    e.paste()
    expect(Object.keys(e.get().doc.assets)).toEqual(['resources/b.txt'])
    expect(e.node.zt?.attachmentName).toBe('附录.txt')
    expect(Object.keys(referencedAssets(newTopic('xap:resources/b.txt'), e.get().doc.assets))).toHaveLength(0)
  })
})
