import { describe, it, expect } from 'vitest'
import { newDoc, newSheet, newTopic } from '../src/core/model'
import { fromTemplate, templates } from '../src/core/templates'
import { insert } from '../src/core/tree'
import { inspectBook, checkedArchive, verifyBook } from '../src/io/compatibility'
import { writeXmind } from '../src/io/xmind'
import { pack, unpack, utf8 } from '../src/io/archive'

describe('Xmind 文件检查', () => {
  it('可以定位缺失的资源、损坏的内部链接和缺少端点的联系线，允许跨画布链接', () => {
    const doc = newDoc()
    const second = newSheet('参考资料')
    doc.sheets.push(second)
    const s = doc.sheets[0]
    const ref = newTopic('去第二页', { href: 'xmind:#' + second.id })
    const valid = newTopic('第二页中心', { href: 'xmind:#' + second.rootTopic.id })
    const missing = newTopic('图片缺失', { image: { src: 'xap:resources/lost.png' } })
    const broken = newTopic('链接错误', { href: 'xmind:#lost' })
    const attached = newTopic('附件', { href: 'xap:resources/%E6%B5%8B%E8%AF%95.txt' })
    const recording = newTopic('录音缺失', {
      href: 'xap:resources/lost.wav',
      zt: { audio: { src: 'xap:resources/lost.wav', name: '录音.wav' } },
    })
    insert(s.rootTopic, [ref, valid, missing, broken, attached, recording])
    doc.assets['resources/测试.txt'] = utf8('正文')
    s.relationships = [{ id: 'missing', class: 'relationship', end1Id: ref.id, end2Id: '404' }]
    const result = inspectBook(doc)
    expect(result.totals).toMatchObject({ sheets: 2, topics: 8, links: 3, files: 2, images: 1, relations: 1 })
    expect(result.issueCount).toBe(4)
    expect(result.issues.map((i) => i.tid).sort()).toEqual([missing.id, broken.id, recording.id, ref.id].sort())
    expect(result.resources).toBe(1)
  })
  for (const classic of [false, true])
    it('内置模板全部可写入后重开并通过内容比较 ' + (classic ? 'XML' : 'JSON'), () => {
      for (let i = 0; i < templates.length; i++) {
        const doc = fromTemplate(i)
        expect(inspectBook(doc).issueCount).toBe(0)
        expect(checkedArchive(doc, classic, doc.sheets[0].id).bytes.length).toBeGreaterThan(0)
      }
    })
  it('拒绝对内容或资源有变化的副本给出通过结果', () => {
    const doc = newDoc()
    doc.assets['resources/readme.txt'] = utf8('zhitu')
    const files = unpack(writeXmind(doc))
    files['resources/readme.txt'] = utf8('ZHITU')
    expect(() => verifyBook(doc, pack(files))).toThrow('资源发生变化')
    files['resources/readme.txt'] = utf8('zhitu')
    doc.sheets[0].rootTopic.title = '另一个标题'
    expect(() => verifyBook(doc, pack(files))).toThrow('主题或联系线')
  })
})
