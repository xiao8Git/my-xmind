import { describe, test, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { strToU8, zipSync, unzipSync, strFromU8 } from 'fflate'
import { readXmind, writeXmind } from '../src/io/xmind'
import {
  children,
  groupOf,
  indexTree,
  insert,
  moveTopics,
  removeTopics,
  addGroup,
  cloneSheet,
  reorder,
} from '../src/core/tree'
import { newTopic, setTitle, noteOf, setStyle } from '../src/core/model'
import { fromTemplate } from '../src/core/templates'

const fixture = () => readXmind(new Uint8Array(readFileSync('tests/fixtures/official.xmind')), '读书会.xmind')
describe('Xmind documents', () => {
  test('reads official generator fixture, preserves multiple sheets, summaries and links', () => {
    const doc = fixture()
    expect(doc.sheets).toHaveLength(2)
    const s = doc.sheets[0]
    expect(noteOf(children(s.rootTopic)[0])).toBe('与成员讨论本月阅读主题')
    expect(s.rootTopic.children?.summary?.[0].title).toBe('活动筹备')
    expect(s.relationships?.[0].end1Id).toEqual(children(s.rootTopic)[2].id)
    setTitle(children(s.rootTopic)[0], '共读书目')
    expect(readXmind(writeXmind(doc), '读书会.xmind').sheets).toEqual(doc.sheets)
  })
  for (const classic of [true, false])
    test('roundtrip rich content, classic = ' + classic, () => {
      const doc = fixture()
      const s = doc.sheets[0],
        t = children(s.rootTopic)[0]
      t.title = '梦想 & 计划 <新> "a"'
      t.href = 'https://example.org/?中文=a&b=c'
      t.image = { src: 'xap:resources/sample.png', width: 128, height: 32 }
      t.zt = { task: { start: '2026-12-13', due: '2026-12-17', owner: '设计' } }
      t.branch = 'folded'
      setStyle(t, { 'fo:color': '#FF4400', 'fo:font-size': '20pt' })
      groupOf(s.rootTopic, 'detached').push(newTopic('自由主题', { position: { x: -120, y: 15 } }))
      groupOf(t, 'callout').push(newTopic('重点'))
      addGroup(s, [t.id], 'boundary', '范围')
      doc.assets['resources/sample.png'] = Uint8Array.of(0, 1, 2, 3, 4)
      const file = writeXmind(doc, { classic })
      const read = readXmind(file, '版本.xmind')
      expect(read.source).toBe(classic ? 'classic' : 'modern')
      expect(read.sheets).toHaveLength(2)
      const root = read.sheets[0].rootTopic
      expect(root.boundaries?.[0].title).toBe('范围')
      expect(read.sheets[0].relationships?.[0].title).toBe('复盘')
      expect(root.summaries?.[0].topicId).toBe(root.children?.summary?.[0].id)
      expect(root.children?.detached?.[0].position?.x).toBe(-120)
      const changed = children(root)[0]
      expect(changed.title).toBe(t.title)
      expect(changed.children?.callout?.[0].title).toBe('重点')
      expect(changed.markers).toEqual(t.markers)
      expect(changed.style?.properties).toEqual(t.style?.properties)
      expect(changed.zt).toEqual(t.zt)
      expect(changed.image).toEqual(t.image)
      expect(changed.labels).toEqual(t.labels)
      expect(changed.href).toBe(t.href)
      expect(read.assets).toEqual(doc.assets)
    })
  test('preserves opaque attributes, attachment, existing manifest and rich notes', () => {
    const doc = fixture()
    const t = doc.sheets[0].rootTopic
    t.extensions = [{ provider: 'example', content: [1, 2, 3] }]
    t.notes = { plain: { content: '123' }, html: { content: '<strong>123</strong>' } }
    t.attributedTitle = [{ text: t.title, attributes: { bold: true } }]
    doc.assets['resources/file.pdf'] = Uint8Array.of(212, 88, 66, 33)
    doc.manifest = { 'file-entries': { 'resources/file.pdf': { mediaType: 'application/pdf' } } }
    doc.metadata = { version: 123 }
    const result = readXmind(writeXmind(doc), 'x')
    expect(result.sheets).toEqual(doc.sheets)
    expect(result.metadata?.version).toBe(123)
    expect(result.manifest).toMatchObject(doc.manifest)
    expect(result.assets).toEqual(doc.assets)
  })
  test('generated style is native and design stays editable after reimport', () => {
    const doc = fromTemplate(1)
    const data = writeXmind(doc)
    const raw = JSON.parse(strFromU8(unzipSync(data)['content.json']))
    expect(raw[0].rootTopic.style.properties['svg:fill']).toBe('#4965EE')
    expect(raw[0].rootTopic.zt).toBeUndefined()
    expect(readXmind(data, '新品发布计划.xmind').sheets).toEqual(doc.sheets)
  })
  test('rejects invalid ZIP, path traversal, corrupted data, empty trees and unsafe XML', () => {
    expect(() => readXmind(new Uint8Array(12), 'x')).toThrow()
    for (const name of ['../test', '/tmp/f', 'a/../../test', '__proto__/a']) {
      expect(() => readXmind(zipSync({ [name]: strToU8('hello') }), 'a')).toThrow(/路径/)
    }
    const data = zipSync({ 'content.json': strToU8('[]') }, { level: 0 })
    expect(() => readXmind(data, 'x')).toThrow(/工作表/)
    data[42] ^= 1
    expect(() => readXmind(data, 'x')).toThrow(/校验/)
    expect(() => readXmind(zipSync({ 'content.xml': strToU8('<!DOCTYPE data><data/>') }), 'x')).toThrow(/DTD/)
  })
})
describe('structural integrity', () => {
  test('keeps annotation ranges valid through edits, prunes stranded links', () => {
    const doc = fixture(),
      s = doc.sheets[0],
      r = s.rootTopic
    const [a, b, c] = children(r)
    const boundary = addGroup(s, [b.id, c.id], 'boundary', '讨论')
    insert(r, [newTopic('导读')], 0)
    expect(r.summaries?.[0].range).toBe('(1,2)')
    expect(boundary?.range).toBe('(2,3)')
    removeTopics(s, [a.id])
    expect(s.relationships).toHaveLength(0)
    expect(r.summaries?.[0].range).toBe('(1,1)')
    removeTopics(s, [b.id])
    expect(r.summaries).toHaveLength(0)
    expect(r.children?.summary).toHaveLength(0)
    expect(boundary?.range).toBe('(1,1)')
  })
  test('does not create cycles, supports indent, outdent and unique clones', () => {
    const s = fixture().sheets[0],
      root = s.rootTopic
    const [a, b] = children(root)
    expect(moveTopics(s, [b.id], children(b)[0].id, 'child')).toBe(false)
    expect(reorder(s, b.id, 'indent')).toBe(true)
    expect(children(a)[0]).toBe(b)
    expect(reorder(s, b.id, 'outdent')).toBe(true)
    expect(children(root)[1]).toBe(b)
    const twin = cloneSheet(s)
    const before = indexTree(root),
      after = indexTree(twin.rootTopic)
    expect([...before.keys()].some((k) => after.has(k))).toBe(false)
    expect(after.has(twin.relationships![0].end2Id)).toBe(true)
    expect(after.has(twin.rootTopic.summaries![0].topicId!)).toBe(true)
  })
})
