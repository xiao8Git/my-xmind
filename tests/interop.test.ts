import { verifyBook, inspectBook } from '../src/io/compatibility'
import { describe, expect, it } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { readXmind, writeXmind } from '../src/io/xmind'
import { children, insert, addGroup, groupOf } from '../src/core/tree'
import { newTopic, setNote, setTitle, setMarker, structures } from '../src/core/model'
import { utf8, unpack } from '../src/io/archive'
import { fromTemplate } from '../src/core/templates'
import { iso, localDay } from '../src/core/tasks'
import { imageType, fileBytes } from '../src/io/assets'
import { layout } from '../src/view/layout'
import { pathsAround } from '../src/view/relations'
import { setRoutes } from '../src/io/files'
import { powerpoint } from '../src/io/pptx'

function example() {
  const doc = readXmind(new Uint8Array(readFileSync('tests/fixtures/official.xmind')), '读书会筹备.xmind')
  const [s, books] = doc.sheets
  const root = s.rootTopic
  setTitle(root, '周末读书会')
  root.structureClass = structures.right[1]
  s.zt = { theme: 'forest', showTasks: true }
  books.zt = { theme: 'aurora' }
  const [book, talk, feedback] = children(root)
  setTitle(book, '共读书目')
  book.href = 'xmind:#' + books.rootTopic.id
  const [location, outline] = children(talk)
  const invitation = newTopic('制作邀请卡', { image: { src: 'xap:resources/zhitu.png', width: 66, height: 66 } })
  insert(talk, [invitation])
  setMarker(outline, 'task', 'task-half')
  outline.zt = { task: { start: iso(localDay()), due: iso(localDay() + 3), owner: '主持人', progress: 50 } }
  setNote(outline, '每人准备一段摘录和一个问题。分享结束后，留十分钟自由讨论。')
  const questions = newTopic('收集问题', {
    href: 'xap:resources/questions.txt',
    zt: { attachmentName: '交流问题.txt' },
  })
  insert(feedback, [questions, newTopic('整理活动照片')])
  groupOf(questions, 'callout').push(newTopic('匿名收集'))
  addGroup(s, [location.id, outline.id, invitation.id], 'boundary', '会前准备')
  setTitle(s.relationships![0], '改进分享')
  s.relationships![0].end2Id = talk.id
  setNote(root, '点击「共读书目」旁边的链接，跳转到下一张画布。点击「收集问题」旁的回形针，保存讨论提纲。')
  insert(children(books.rootTopic)[0], [newTopic('设计心理学'), newTopic('写给大家看的设计书')])
  insert(children(books.rootTopic)[1], [newTopic('山茶文具店'), newTopic('小王子')])
  doc.assets['resources/zhitu.png'] = new Uint8Array(readFileSync('tests/fixtures/symbol.png'))
  doc.assets['resources/questions.txt'] = utf8(
    '本期读书会\n1. 哪个细节改变了你对这本书的理解？\n2. 哪个观点可以在下周尝试？\n3. 你推荐下次一起读什么？\n',
  )
  doc.sheets.push(fromTemplate(3).sheets[0])
  doc.sheets[2].title = '里程碑示例'
  return doc
}
describe('跨软件示例', () => {
  for (const classic of [false, true])
    it('保存与重开图文、内部链接、任务和附件 ' + (classic ? 'XML' : 'JSON'), async () => {
      const doc = example()
      const bytes = writeXmind(doc, { classic })
      expect(inspectBook(doc).issueCount).toBe(0)
      expect(verifyBook(doc, bytes)).toBe(Object.keys(doc.assets).length)
      const result = readXmind(bytes, '示例.xmind')
      expect(result.sheets).toHaveLength(3)
      const [book, talk, feedback] = children(result.sheets[0].rootTopic)
      expect(book.href).toEqual('xmind:#' + result.sheets[1].rootTopic.id)
      const items = children(talk)
      expect(talk.boundaries?.[0].range).toBe('(0,2)')
      expect(items[1].zt?.task?.owner).toBe('主持人')
      expect(imageType(fileBytes(items[2].image!.src, result.assets)!)).toBe('image/png')
      expect([...fileBytes(children(feedback)[0].href!, result.assets)!]).toEqual([
        ...doc.assets['resources/questions.txt'],
      ])
      expect(unpack(bytes)['resources/zhitu.png']).toEqual(doc.assets['resources/zhitu.png'])
      if (process.env.WRITE_EXAMPLES === '1') {
        mkdirSync('.cache', { recursive: true })
        mkdirSync('release', { recursive: true })
        writeFileSync('release/' + (classic ? '读书会示例-XMind8' : '读书会示例') + '.xmind', bytes)
        if (!classic) writeFileSync('.cache/读书会演示.pptx', await powerpoint(doc.sheets, doc.assets, doc.name))
      }
    })
})
it('本机模型实际生成的导图与图片能完整重开', () => {
  const bytes = new Uint8Array(readFileSync('tests/fixtures/ai-generated.xmind'))
  const doc = readXmind(bytes, 'AI生成示例.xmind')
  expect(doc.sheets).toHaveLength(5)
  expect(doc.sheets[4].rootTopic.title).toBe('夏季摄影展')
  expect(doc.sheets[4].rootTopic.id).not.toBe(doc.sheets[0].rootTopic.id)
  expect(doc.sheets[2].rootTopic.title).toContain('读书会')
  expect(doc.sheets[3].rootTopic.title).toContain('阳台花园')
  expect(doc.sheets[3].rootTopic.image?.src).toBeTruthy()
  expect(inspectBook(doc).issueCount).toBe(0)
  verifyBook(doc, writeXmind(doc))
  if (process.env.WRITE_EXAMPLES === '1') {
    mkdirSync('release', { recursive: true })
    writeFileSync('release/AI生成示例.xmind', bytes)
  }
})

it('本机 AI 透明配图可以在新旧两种格式中读取并原样保存', () => {
  const bytes = new Uint8Array(readFileSync('tests/fixtures/ai-art.xmind'))
  const doc = readXmind(bytes, 'AI配图示例.xmind')
  const root = doc.sheets[0].rootTopic
  expect(root.image).toMatchObject({ width: 160, height: 160 })
  const data = fileBytes(root.image!.src, doc.assets)!
  expect(imageType(data)).toBe('image/png')
  expect(writeXmind(doc)).toEqual(bytes)
  const sheet = doc.sheets[0]
  const changes = pathsAround(layout(sheet), root.id)
  expect(changes.size).toBe(1)
  setRoutes(sheet, changes)
  expect(pathsAround(layout(sheet), root.id).size).toBe(0)
  const adjusted = writeXmind(doc)
  verifyBook(doc, adjusted)
  const xml = writeXmind(doc, { classic: true })
  const classic = readXmind(xml, 'AI配图示例-XMind8.xmind')
  const image = classic.sheets[0].rootTopic.image!
  expect(image).toMatchObject({ width: 160, height: 160 })
  expect(fileBytes(image.src, classic.assets)).toEqual(data)
  if (process.env.WRITE_EXAMPLES === '1') {
    mkdirSync('release', { recursive: true })
    writeFileSync('release/AI配图示例.xmind', adjusted)
    mkdirSync('.cache/fixtures', { recursive: true })
    writeFileSync('.cache/fixtures/枝图配图新版测试.xmind', adjusted)
    writeFileSync('.cache/fixtures/枝图配图旧版测试.xmind', xml)
  }
})
