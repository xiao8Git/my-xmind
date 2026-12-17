import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { expect, it, describe } from 'vitest'
import { type Doc, newDoc, newSheet, newTopic, setNote, noteOf, setStyle, type Topic } from '../src/core/model'
import { addGroup, children, indexTree, insert } from '../src/core/tree'
import { collectContext } from '../src/core/agent'
import { initialModel } from '../src/io/ai'
import { parseProposal, prepare, proposalText, reviewedChanges, standalonePreview } from '../src/io/proposals'
import { runJob } from '../src/io/agent'
import { checkedArchive } from '../src/io/compatibility'
import { readXmind } from '../src/io/xmind'
import { layout } from '../src/view/layout'
import { rearrange } from '../src/core/restructure'

function sample() {
  const sheet = newSheet('春日活动', '读书会', 'right')
  const root = sheet.rootTopic
  const book = newDoc('查重测试', sheet)
  const [a, b, c, d] = ['场地', '预算', '场 地', '人员'].map((t) => newTopic(t))
  insert(root, [a, b, c, d])
  const dest = { sid: sheet.id, tid: root.id, title: root.title }
  return { a, b, c, d, book, root, sheet, dest }
}
const options = { structure: 'down' as const, theme: 'ink' }
const titles = (t: Topic) => children(t).map((v) => v.title)
function parse(book: Doc, edits: unknown[], scope: 'sheet' | 'book' = 'sheet') {
  const ctx = collectContext(book, book.sheets[0].id, [], scope)
  return parseProposal(JSON.stringify({ edits }), 'chat', ctx, book)
}
const offline = (base: Doc) =>
  runJob(
    {
      base,
      node: base.sheets[0].rootTopic,
      previous: [],
      config: initialModel,
      context: collectContext(base, base.sheets[0].id, [], 'sheet', false),
      options: { mode: 'merge', instruction: '', depth: 'short', tone: '', language: '简体中文', material: '' },
    },
    new AbortController().signal,
    () => {},
  )
describe('对话改图与离线查重', () => {
  it('对话批量添加并列子主题，单项内换行不会悄悄变成下级或引入外部链接', () => {
    const { book, dest } = sample()
    const p = parse(book, [{ op: 'append', target: 2, items: ['实地\n确认', '[线上调查](https://example.org/)'] }])
    const next = prepare(book, dest, 'chat', p, 'changes', options)
    const parent = children(next.doc.sheets[0].rootTopic)[0]
    expect(titles(parent)).toEqual(['实地 确认', '线上调查'])
    expect(children(parent)[1].href).toBeUndefined()
    for (const items of [[], [''], [{}]])
      expect(parse(book, [{ op: 'append', target: 2, items }]).changes).toHaveLength(0)
  })
  it('在副本中保留主项样式、标题、子树、评论、备注、标签和插图，重定向链接、联系和依赖', async () => {
    const { a, b, c, d, sheet, book, root, dest } = sample()
    a.customWidth = 180
    a.attributedTitle = [
      { text: '场', 'fo:color': '#0000ff' },
      { text: '地', 'fo:font-weight': 'bold' },
    ]
    setStyle(a, { 'fo:font-size': '20pt', 'svg:fill': '#fff3db' })
    a.labels = ['内部', '公开']
    c.labels = ['公开', '待定']
    a.comments = [{ id: 'c1', content: '已联系', author: '甲' }]
    c.comments = [{ id: 'c2', content: '去看场地', author: '乙' }]
    setNote(a, '至少二十人')
    setNote(c, '需要投影')
    insert(a, [newTopic('联系图书馆')])
    insert(c, [newTopic('实地踏勘', { position: { x: 318, y: 14 } })])
    c.image = { src: 'xap:resources/场地.png', width: 54, height: 73 }
    book.assets['resources/场地.png'] = new Uint8Array([5, 8])
    c.zt = { task: { owner: '张老师' } }
    b.href = 'xmind:#' + c.id
    d.zt = { task: { dependsOn: [a.id, c.id] } }
    d.extensions = [{ provider: 'org.xmind.ui.task', content: { dependencies: [{ topicId: c.id }] } }]
    sheet.relationships = [
      {
        id: 'rel',
        class: 'relationship',
        end1Id: b.id,
        end2Id: c.id,
        controlPoints: { 0: { angle: -0.5, amount: 0.2 } },
      },
    ]
    const before = JSON.stringify(book)
    const proposal = await offline(book)
    expect(proposal.changes).toHaveLength(1)
    expect(proposal.copyOnly).toBe(true)
    expect(proposalText(proposal)).toContain('并入')
    const next = prepare(book, dest, 'merge', proposal, 'changes', options)
    expect(JSON.stringify(book)).toBe(before)
    expect(next.doc.sheets[0]).toBe(sheet)
    expect(next.doc.sheets).toHaveLength(2)
    const result = next.doc.sheets[1]
    const [first, second, third] = children(result.rootTopic)
    expect(titles(result.rootTopic)).toEqual(['场地', '预算', '人员'])
    expect(result.rootTopic.structureClass).toBe(root.structureClass)
    expect(titles(first)).toEqual(['联系图书馆', '实地踏勘'])
    expect(first.style!.properties).toEqual(a.style!.properties)
    expect(first.attributedTitle).toEqual(a.attributedTitle)
    expect(first.customWidth).toBe(180)
    expect(first.image).toEqual(c.image)
    expect(first.zt?.task?.owner).toBe('张老师')
    expect(children(first)[1].position).toEqual({ x: 318, y: 14 })
    expect(first.labels).toEqual(['内部', '公开', '待定'])
    expect(noteOf(first)).toBe('至少二十人\n\n需要投影')
    expect(first.comments).toHaveLength(2)
    expect(second.href).toBe('xmind:#' + first.id)
    expect(third.zt?.task?.dependsOn).toEqual([first.id])
    expect(third.extensions).toMatchObject([{ content: { dependencies: [{ topicId: first.id }] } }])
    expect(result.relationships?.[0]).toMatchObject({
      end1Id: second.id,
      end2Id: first.id,
      controlPoints: sheet.relationships[0].controlPoints,
    })
    expect(first.id).not.toBe(a.id)
    expect(Object.keys(standalonePreview(next).assets)).toEqual(['resources/场地.png'])
  })
  it.each([false, true])('重排、移动、合并在保存重开后仍保持标题样式和关系，旧格式 %s', (legacy) => {
    const { a, c, d, b, sheet, book, dest } = sample()
    setStyle(a, { 'fo:font-size': '20pt', 'svg:fill': '#fff3db' })
    setNote(c, '检查灯光')
    c.labels = ['周一']
    c.href = 'https://example.com'
    sheet.relationships = [{ class: 'relationship', id: 'ref', end1Id: b.id, end2Id: c.id, title: '报销' }]
    d.href = 'xmind:#' + c.id
    insert(d, [newTopic('摄影师')])
    const proposal = parse(book, [
      { op: 'merge', target: 2, members: [4] },
      { op: 'order', target: 1, members: [3, 2] },
      { op: 'move', target: 5, to: 3 },
      { op: 'note', target: 3, text: '另请核对开支' },
    ])
    expect(proposal.warnings).toEqual([])
    const next = prepare(book, dest, 'chat', proposal, 'changes', options)
    for (const all of [next.doc, standalonePreview(next)]) {
      const bytes = checkedArchive(all, legacy, next.sid).bytes
      const again = readXmind(bytes, '整理.xmind')
      const copy = again.sheets.at(-1)!
      expect(titles(copy.rootTopic)).toEqual(['预算', '场地'])
      const [budget, room] = children(copy.rootTopic)
      expect(titles(budget)).toEqual(['人员'])
      expect(children(budget)[0].href).toBe('xmind:#' + room.id)
      expect(noteOf(budget)).toBe('另请核对开支')
      expect(noteOf(room)).toBe('检查灯光')
      expect(room.href).toBe('https://example.com')
      expect(room.style?.properties).toMatchObject(a.style!.properties)
      expect(copy.relationships?.[0]).toMatchObject({ end1Id: budget.id, end2Id: room.id })
    }
  })
  it('重排指定的少数节点时不挤占其他位置，外框和概要保持原成员', () => {
    const { root, sheet, book, dest, a, b, c } = sample()
    insert(root, [newTopic('接待')])
    addGroup(sheet, [a.id, b.id], 'boundary', '筹备')
    addGroup(sheet, [a.id, b.id], 'summary', '准备阶段')
    const sorted = parse(book, [{ op: 'order', target: 1, members: [4, 5, 2, 3] }])
    const copy = prepare(book, dest, 'chat', sorted, 'changes', options).doc.sheets[1].rootTopic
    expect(titles(copy)).toEqual([c.title, '人员', '场地', '预算', '接待'])
    expect(copy.boundaries?.[0].range).toBe('(2,3)')
    expect(copy.summaries?.[0].range).toBe('(2,3)')
    expect(copy.children?.summary?.[0].id).toBe(copy.summaries?.[0].topicId)
    const partial = parse(book, [{ op: 'order', target: 1, members: [6, 4] }])
    expect(titles(prepare(book, dest, 'chat', partial, 'changes', options).doc.sheets[1].rootTopic)).toEqual([
      '场地',
      '预算',
      '接待',
      '人员',
      '场 地',
    ])
    const invalid = parse(book, [
      { op: 'order', target: 1, members: [2, 4, 3] },
      { op: 'move', target: 2, to: 4 },
    ])
    expect(invalid.changes).toHaveLength(0)
    expect(invalid.warnings.join('')).toContain('外框')
  })
  it('不允许跨画布移动、伪造编号、越权操作、把分支移入自身或拆走概要主题', () => {
    const { root, sheet, book, a, b } = sample()
    insert(a, [newTopic('桌椅')])
    addGroup(sheet, [a.id, b.id], 'summary', '还要核对')
    book.sheets.push(newSheet('另一张'))
    const before = JSON.stringify(root)
    const bad = parse(
      book,
      [
        { op: 'move', target: 2, to: 3 },
        { op: 'move', target: 1, to: 4 },
        { op: 'move', target: 7, to: 4 },
        { op: 'move', target: 6, to: 8 },
        { op: 'merge', target: 2, members: [3] },
        { op: 'order', target: 1, members: [5, 5] },
        { op: 'merge', target: 4, members: [99, 5] },
      ],
      'book',
    )
    expect(bad.changes).toHaveLength(0)
    const ctx = collectContext(book, sheet.id, [a.id], 'topic')
    expect(parseProposal('{"edits":[{"op":"move","target":1,"to":2}]}', 'chat', ctx, book).changes).toHaveLength(0)
    expect(
      parseProposal('{"edits":[{"op":"rename","target":1,"text":"篡改"}]}', 'merge', ctx, book).changes,
    ).toHaveLength(0)
    expect(JSON.stringify(root)).toBe(before)
  })
  it('允许逐个勾选，改变主项时重查冲突，不影响其他行及原图', async () => {
    const { book, root, dest } = sample()
    insert(root, [newTopic(' 场地'), newTopic('子主题'), newTopic('子主题')])
    const p = await offline(book)
    expect(p.changes).toHaveLength(1)
    const item = p.changes[0]
    expect(item.members).toHaveLength(2)
    const changes = reviewedChanges(
      [
        {
          ...item,
          target: item.members![0],
          members: [item.target!, item.members![1]],
          excluded: [item.members![1].n],
        },
      ],
      [],
    )
    const next = prepare(book, dest, 'merge', { ...p, changes }, 'changes', options)
    expect(titles(next.doc.sheets[1].rootTopic)).toEqual(['预算', '场 地', '人员', ' 场地', '子主题', '子主题'])
    expect(item.members).toHaveLength(2)
    expect(reviewedChanges(p.changes, [0])).toEqual([])
  })
  it('冲突任务、富文本、附件、自连接和特殊分支会被跳过，无半成品', async () => {
    for (const type of ['task', 'notes', 'attachment', 'self', 'dep', 'special', 'href', 'unknown']) {
      const { a, b, c, sheet, book } = sample()
      if (type === 'task') {
        a.zt = { task: { owner: '张' } }
        c.zt = { task: { owner: '王' } }
      }
      if (type === 'notes') {
        a.notes = { html: '<b>abc</b>' }
        c.notes = { realHTML: '<em>123</em>' }
      }
      if (type === 'attachment') {
        a.href = 'xap:resources/a'
        c.href = 'xap:resources/b'
      }
      if (type === 'self') sheet.relationships = [{ class: 'relationship', id: 'r', end1Id: a.id, end2Id: c.id }]
      if (type === 'dep') {
        c.zt = { task: { dependsOn: [b.id] } }
        b.zt = { task: { dependsOn: [a.id] } }
      }
      if (type === 'special') c.children = { callout: [newTopic('批注')] }
      if (type === 'href') a.href = 'xmind:#' + c.id
      if (type === 'unknown') {
        a.extra = { opaque: 15 }
        c.extra = { opaque: 20 }
      }
      const before = JSON.stringify(sheet)
      const refs = collectContext(book, sheet.id, [], 'sheet').refs
      expect(() => rearrange(sheet, 'merge', { target: refs[1], members: [refs[3]] }), type).toThrow()
      expect(JSON.stringify(sheet)).toBe(before)
      const p = await offline(book)
      expect(p.changes, type).toHaveLength(0)
      expect(p.warnings.length).toBeGreaterThan(0)
    }
  })
  it('不因单选改动而把混合建议写回原图；整本副本自动重定向跨页跳转', () => {
    const { book, c, dest, sheet } = sample()
    const other = newSheet('另一页')
    other.rootTopic.href = 'xmind:#' + c.id
    book.sheets.push(other)
    const mixed = parse(
      book,
      [
        { op: 'merge', target: 2, members: [4] },
        { op: 'rename', target: 6, text: '索引' },
      ],
      'book',
    )
    const selected = { ...mixed, changes: reviewedChanges(mixed.changes, [0]) }
    const partial = prepare(book, dest, 'chat', selected, 'changes', options)
    expect(partial.doc.sheets).toHaveLength(3)
    expect(partial.doc.sheets[1]).toBe(other)
    const complete = prepare(book, dest, 'chat', mixed, 'changes', options)
    expect(complete.doc.sheets).toHaveLength(4)
    expect(complete.doc.sheets[0]).toBe(sheet)
    const index = complete.doc.sheets.find((s) => s.rootTopic.title === '索引')!
    const main = complete.doc.sheets.find((s) => s.id === complete.sid)!
    expect(indexTree(main.rootTopic).has(index.rootTopic.href!.slice(7))).toBe(true)
    expect(index.rootTopic.href).toBe('xmind:#' + children(main.rootTopic)[0].id)
  })
})
it('同一份导图中并排保留原始版、整理结果和未选画布，逐页复核新旧格式', async () => {
  const source = readFileSync('tests/fixtures/ai-structure.xmind')
  const book = readXmind(new Uint8Array(source), '读书会筹备.xmind')
  const sheet = book.sheets[0]
  const proposal = await offline(book)
  expect(proposal.changes).toHaveLength(2)
  const primary = proposal.changes[0]
  const all = [primary.target!, ...primary.members!]
  primary.target = all[1]
  primary.members = [all[0], all[2]]
  const result = prepare(
    book,
    { sid: sheet.id, tid: sheet.rootTopic.id, title: sheet.rootTopic.title },
    'merge',
    proposal,
    'changes',
    options,
  )
  const modern = checkedArchive(result.doc, false, result.sid).bytes
  const saved = readXmind(modern, '读书会整理.xmind')
  expect(saved.sheets.slice(0, 2)).toEqual(book.sheets)
  expect(saved.sheets).toHaveLength(3)
  const standalone = standalonePreview(result)
  const scene = layout(standalone.sheets[0])
  expect(result.autoPaths).toBe(1)
  expect(scene.relations[0].label.x + scene.relations[0].label.w).toBeLessThan(
    scene.lookup.get(children(standalone.sheets[0].rootTopic)[1].id)!.x,
  )
  expect(sheet.relationships?.[0].controlPoints ?? {}).toEqual({})
  const noRouting = prepare(
    book,
    { sid: sheet.id, tid: sheet.rootTopic.id, title: sheet.rootTopic.title },
    'merge',
    proposal,
    'changes',
    { ...options, avoidOverlaps: false },
  )
  expect(noRouting.autoPaths).toBe(1)
  expect(noRouting.doc.sheets[2].relationships?.[0].controlPoints ?? {}).toEqual({})
  const preview = checkedArchive(standalone, false, result.sid).bytes
  const old = checkedArchive(standalone, true, result.sid).bytes
  for (const bytes of [preview, old]) {
    const again = readXmind(bytes, '整理副本.xmind')
    expect(again.sheets).toHaveLength(1)
    const handles = again.sheets[0].relationships?.[0].controlPoints
    expect(Object.keys(handles ?? {})).toHaveLength(2)
    const root = again.sheets[0].rootTopic
    expect(titles(root)).toEqual(['安排分享', '会后反馈', '推荐书目'])
    const [talk, feedback, books] = children(root)
    expect(titles(talk)).toEqual(['预订教室', '准备提纲'])
    expect(titles(feedback)).toEqual(['发出问卷'])
    expect(titles(books)).toEqual(['现场投票', '征集提名', '统计票数'])
    expect(books.style?.properties['svg:fill']).toBe('#d2f7e1')
    expect(feedback.href).toBe('xmind:#' + books.id)
    expect(root.summaries?.[0].range).toBe('(0,0)')
  }
  if (process.env.ZHITU_LAYOUT_FIXTURES === '1') {
    mkdirSync('.cache/fixtures', { recursive: true })
    for (const [i, title] of ['原图', '原稿回存', '副本新版', '副本旧版'].entries())
      writeFileSync('.cache/fixtures/枝图整理' + title + '.xmind', [source, modern, preview, old][i])
  }
  if (process.env.WRITE_EXAMPLES === '1') {
    mkdirSync('release', { recursive: true })
    writeFileSync('release/AI整理示例.xmind', modern)
  }
})
