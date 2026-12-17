import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { decode, unpack } from '../src/io/archive'
import { noteRuns, appendedNotes } from '../src/core/rich'
import { newDoc, newSheet, newTopic, setStyle, noteOf, type Doc } from '../src/core/model'
import { titleRuns, runStyle, reviseRuns, plainRuns } from '../src/core/rich'
import { collectContext, composePrompt, validateJob, type AgentOptions } from '../src/core/agent'
import { editor } from '../src/core/editor'
import { applyReview } from '../src/ui/AiResult'
import { parseProposal, prepare, standalonePreview } from '../src/io/proposals'
import { readXmind } from '../src/io/xmind'
import { checkedArchive } from '../src/io/compatibility'
import { comparePresentation } from '../src/io/differences'
import { sameBytes } from '../src/io/preserve'
import { initialModel } from '../src/io/ai'
import { planRequests } from '../src/io/agent'

const sourceSlices = [
  { text: '春季', attributes: { 'fo:color': '#de4635', 'fo:font-weight': 'bold' }, privateSetting: '未公开字段' },
  { text: '读书会', 'fo:font-family': 'PingFang SC', 'fo:font-style': 'italic' },
]
const options: AgentOptions = {
  mode: 'adapt',
  instruction: '',
  material: '夏季摄影展，由征集到展出',
  depth: 'normal',
  language: '英语',
  tone: '',
}
const destStyle = { structure: 'mind' as const, theme: 'aurora' }
function original() {
  const sheet = newSheet('原图', '春季读书会')
  const doc = newDoc('富文本', sheet)
  const root = sheet.rootTopic
  root.attributedTitle = structuredClone(sourceSlices)
  root.customWidth = 218
  root.structureClass = 'org.xmind.ui.logic.right'
  setStyle(root, {
    'svg:fill': '#acd2f0',
    'fo:font-size': '19pt',
    'shape-class': 'org.xmind.topicShape.roundedRect',
  })
  const a = newTopic('收集推荐', {
    notes: { plain: { content: '私人备忘\n' } },
    zt: { task: { due: '2027-04-23', owner: '小夏' } },
    href: 'xap:resources/list.txt',
  })
  const b = newTopic('选书', { zt: { task: { dependsOn: [a.id], due: '2027-04-24' } }, href: 'xmind:#' + a.id })
  const floating = newTopic('备选场地', { position: { x: 172.25, y: -94.5 } })
  root.children = { attached: [a, b], detached: [floating] }
  root.boundaries = [{ id: 'edge', class: 'boundary', range: '(0,1)', title: '准备' }]
  sheet.relationships = [
    {
      id: 'relation',
      class: 'relationship',
      end1Id: a.id,
      end2Id: floating.id,
      title: '留意',
      controlPoints: { 0: { angle: 0.46, amount: 0.28 } },
    },
  ]
  doc.assets['resources/list.txt'] = new TextEncoder().encode('绝密名单')
  doc.sheets.push(newSheet('另一画布', '不公开的部分'))
  return doc
}
function job(doc: Doc) {
  const sheet = doc.sheets[0]
  const dest = { sid: sheet.id, tid: sheet.rootTopic.id, title: sheet.rootTopic.title }
  const context = collectContext(doc, sheet.id, [], 'sheet', true, true)
  return { context, dest }
}
function titleProposal(doc: Doc, parts?: unknown, mode: 'adapt' | 'translate' = 'adapt') {
  const { context } = job(doc)
  return parseProposal(
    JSON.stringify({
      titles: [
        { n: 1, text: '夏季摄影展', parts, style: { properties: { 'svg:fill': '#ffffff' } } },
        { n: 2, text: '征集作品' },
        { n: 3, text: '举行展览' },
        { n: 4, text: '备选场地' },
      ],
    }),
    mode,
    context,
    doc,
  )
}
describe('AI 安全追加富文本备注', () => {
  it('保留现代备注的原始列表、链接、私有字段及两种 HTML 表示', () => {
    const html =
      '<html><body><ul><li><a href="https://example.org" data-order="1"><b>书目</b></a></li><li>讲座</li></ul></body></html>'
    const source = original()
    const root = source.sheets[0].rootTopic
    root.notes = {
      plain: { content: '书目\n讲座\n' },
      realHTML: { content: html, version: 5 },
      html: '<b>书目</b><br/>讲座',
      other: { key: '保留' },
    }
    const bytes = checkedArchive(source, false, source.sheets[0].id).bytes
    const doc = readXmind(bytes, '原始列表.xmind')
    const { dest, context } = job(doc)
    const text = '<img src="bad"> & <a href="file:xx">文字</a>\n第二行'
    const proposal = parseProposal(
      JSON.stringify({ edits: [{ op: 'note', target: 1, text }] }),
      'chat',
      context,
      doc,
    )
    const result = prepare(doc, dest, 'chat', proposal, 'changes', destStyle)
    const file = checkedArchive(result.doc, false, dest.sid).bytes
    const updated = readXmind(file, '追加备注.xmind').sheets[0].rootTopic
    expect(noteOf(updated)).toBe('书目\n讲座\n\n' + text)
    expect(updated.notes?.other).toEqual({ key: '保留' })
    const full = updated.notes?.realHTML as { content: string; version: number }
    expect(full.version).toBe(5)
    expect(full.content).toContain(html.replace('</body></html>', ''))
    expect(full.content).toContain('&lt;img src="bad"&gt; &amp; &lt;a')
    expect(full.content).toMatch(/第二行<\/p><\/body><\/html>$/)
    expect(updated.notes?.html).toContain('<b>书目</b><br/>讲座')
    expect(updated.notes?.html).not.toContain('<img')
    expect(noteRuns(updated)[0]).toMatchObject({ text: '书目', 'fo:font-weight': 'bold' })
    expect(plainRuns(noteRuns(updated))).toBe(noteOf(updated))
    expect(doc.sheets[0].rootTopic.notes).toEqual(root.notes)
  })
  it('在原始 XML 上只追加段落，保留文字样式的原始引用和完整样式文件', () => {
    const bytes = new Uint8Array(readFileSync('tests/fixtures/xmind-sdk-xml/xmind_native_elements.xmind'))
    const source = unpack(bytes)
    const doc = readXmind(bytes, '旧版示例.xmind')
    const [sheet] = doc.sheets
    const item = sheet.rootTopic.children!.attached![2]
    const context = collectContext(doc, sheet.id, [item.id], 'topic')
    const text = '新内容 <i>示例</i>\n更多 & 答疑'
    const proposal = parseProposal(text, 'ask', context, doc)
    const result = prepare(
      doc,
      { sid: sheet.id, tid: item.id, title: item.title },
      'ask',
      proposal,
      'note',
      destStyle,
    )
    const written = checkedArchive(result.doc, true, sheet.id).bytes
    const file = unpack(written)
    expect(sameBytes(source['styles.xml'], file['styles.xml'])).toBe(true)
    expect(decode(file['content.xml'])).toContain(
      '<xhtml:span style-id="38air3g48jn260tsuirmfqa6j7">demo</xhtml:span>',
    )
    expect(decode(file['content.xml'])).toContain('新内容 &lt;i')
    const again = readXmind(written, '又见.xmind').sheets[0].rootTopic.children!.attached![2]
    expect(noteOf(again)).toBe('备注demo\n\n' + text)
    expect(noteRuns(again)[1]).toMatchObject({ text: 'demo', 'fo:font-weight': 'bold', 'fo:font-style': 'italic' })
    expect(plainRuns(noteRuns(again))).toBe(noteOf(again))
    expect(appendedNotes(undefined, '新段落')).toEqual({ plain: { content: '新段落\n' } })
  })
})

describe('AI 套用原图、分段翻译和可逆编辑', () => {
  it('只发送文字片段和指定材料，不发送文件、样式、备注、原始标识和其他画布', () => {
    const doc = original()
    const { context, dest } = job(doc)
    const prompt = composePrompt(options, context)
    expect(context.refs[0].parts).toEqual(['春季', '读书会'])
    expect(prompt.user).toContain('片段 ["春季","读书会"]')
    expect(prompt.system).toContain('parts')
    const plan = planRequests({
      base: doc,
      context,
      node: doc.sheets[0].rootTopic,
      options,
      config: { ...initialModel, engine: 'lmstudio' },
      previous: [],
    })
    expect(composePrompt(options, plan.groups[0]).user).toContain(options.material)
    for (const secret of [
      dest.tid,
      dest.sid,
      'de4635',
      'PingFang',
      '未公开字段',
      '私人备忘',
      '小夏',
      '绝密名单',
      'list.txt',
      '不公开的部分',
    ])
      expect(prompt.user).not.toContain(secret)
    expect(() => validateJob({ ...options, material: '' }, context, 'lmstudio')).toThrow('新主题')
    expect(() => validateJob(options, collectContext(doc, dest.sid, [], 'book', false, true), 'lmstudio')).toThrow(
      '同一张画布',
    )
  })
  it.each([false, true])('按片段映射标题、检查副本与归档，原文无改动，旧版 %s', (classic) => {
    const originalDoc = original()
    const { bytes } = checkedArchive(originalDoc, classic, originalDoc.sheets[0].id)
    const doc = readXmind(bytes, '模板.xmind')
    const { dest } = job(doc)
    expect(doc.sheets[0].rootTopic.attributedTitle).toEqual(sourceSlices)
    const proposal = titleProposal(doc, ['夏季', '摄影展'])
    expect(proposal.warnings).toEqual([])
    const next = prepare(doc, dest, 'adapt', proposal, 'changes', destStyle)
    expect(next.doc.sheets[0]).toBe(doc.sheets[0])
    expect(next.doc.sheets[1]).toBe(doc.sheets[1])
    expect(next.doc.sheets[2].title).toBe('夏季摄影展')
    expect(next.doc.sheets[2].id).toBe(next.sid)
    const old = doc.sheets[0].rootTopic
    const saved = checkedArchive(next.doc, classic, next.sid)
    const second = readXmind(saved.bytes, '新图.xmind')
    expect(second.sheets[0]).toEqual(doc.sheets[0])
    const copy = second.sheets.at(-1)!
    const t = copy.rootTopic
    expect(t.id).not.toBe(old.id)
    expect(t.structureClass).toBe(old.structureClass)
    expect(t.customWidth).toEqual(old.customWidth)
    expect(t.style?.properties).toEqual(old.style?.properties)
    expect(t.attributedTitle).toEqual([
      { ...sourceSlices[0], text: '夏季' },
      { ...sourceSlices[1], text: '摄影展' },
    ])
    expect(t.children?.detached?.[0].position).toEqual(old.children?.detached?.[0].position)
    expect(t.boundaries?.[0].range).toBe(old.boundaries?.[0].range)
    const [a, b] = t.children!.attached!
    expect([a.title, b.title]).toEqual(['征集作品', '举行展览'])
    expect(noteOf(a)).toBe('私人备忘')
    expect(a.href).toBe('xap:resources/list.txt')
    expect(second.assets['resources/list.txt']).toEqual(doc.assets['resources/list.txt'])
    expect(b.href).toBe('xmind:#' + a.id)
    expect(b.zt?.task?.dependsOn).toEqual([a.id])
    expect(copy.relationships?.[0]).toMatchObject({
      end1Id: a.id,
      end2Id: t.children?.detached?.[0].id,
      controlPoints: doc.sheets[0].relationships?.[0].controlPoints,
    })
    expect(checkedArchive(second, classic, next.sid).identical).toBe(true)
    editor.open(doc)
    expect(applyReview(doc, next)).toBe(true)
    expect(editor.sheet.id).toBe(next.sid)
    editor.history()
    expect(sameBytes(checkedArchive(editor.get().doc, classic, dest.sid).bytes, bytes)).toBe(true)
    editor.history(true)
    expect(editor.sheet.id).toBe(next.sid)
    editor.open(newDoc())
  })
  it('可选择清除副本中的旧任务、评论、媒体和备注，单独导出仅含目标画布的数据', () => {
    const source = original()
    const a = source.sheets[0].rootTopic.children!.attached![0]
    a.labels = ['旧标签']
    a.comments = [{ id: 'comment1', author: '甲', content: '旧评论' }]
    a.markers = [{ markerId: 'priority-2' }, { markerId: 'task-half' }, { markerId: 'flag-blue' }]
    a.extensions = [
      { provider: 'org.xmind.ui.task', content: { owner: '小夏', assignee: '小夏', progress: 0.5 } },
      { provider: 'editor.preserve', content: { x: 25 } },
    ]
    source.sheets[0].rootTopic.href = 'xmind:#' + source.sheets[1].rootTopic.id
    source.assets['resources/private.txt'] = new TextEncoder().encode('私有附件')
    source.sheets[1].rootTopic.href = 'xap:resources/private.txt'
    const doc = readXmind(checkedArchive(source, false, source.sheets[0].id).bytes, '含附件.xmind')
    const proposal = titleProposal(doc, ['夏季', '摄影展'])
    for (const omitMedia of [false, true]) {
      const next = prepare(doc, job(doc).dest, 'adapt', proposal, 'changes', {
        ...destStyle,
        omitDetails: true,
        omitMedia,
      })
      expect(next.doc.sheets[0]).toBe(doc.sheets[0])
      const edited = next.doc.sheets.at(-1)!
      const [c, d] = edited.rootTopic.children!.attached!
      expect(noteOf(c)).toBe('')
      expect(c.zt?.task).toBeUndefined()
      expect(c.comments).toBeUndefined()
      expect(c.labels).toBeUndefined()
      expect(c.markers?.map((m) => m.markerId)).toEqual(['flag-blue'])
      expect(c.extensions).toEqual([{ provider: 'editor.preserve', content: { x: 25 } }])
      expect(d.href).toBe(omitMedia ? undefined : 'xmind:#' + c.id)
      const selected = standalonePreview(next)
      expect(selected.original).toBeUndefined()
      expect(selected.sheets).toHaveLength(1)
      expect(selected.sheets[0].rootTopic.href).toBeUndefined()
      expect(selected.assets['resources/private.txt']).toBeUndefined()
      const file = checkedArchive(selected, false, next.sid).bytes
      const zip = unpack(file)
      expect(Object.keys(zip).some((k) => k.includes('private.txt'))).toBe(false)
      expect(!!zip['resources/list.txt']).toBe(!omitMedia)
      expect(decode(zip['content.json'])).not.toMatch(
        /未公开的部分|不公开的部分|私有附件|私人备忘|小夏|旧评论|旧标签|春季读书会/,
      )
      expect(next.doc.assets['resources/private.txt']).toBeTruthy()
    }
  })
  it('拒收无效片段或样式注入，退回本地分配并显示提醒', () => {
    const doc = original()
    for (const parts of [['少了一段'], [{ text: '夏季' }, '摄影展'], ['秋季', '摄影展'], ['', '夏季摄影展']]) {
      const proposal = titleProposal(doc, parts, 'translate')
      expect(proposal.warnings.join('')).toContain('局部格式')
      expect(proposal.changes[0].parts).toBeUndefined()
      const changed = prepare(doc, job(doc).dest, 'translate', proposal, 'changes', destStyle).doc.sheets[0]
      const root = changed.rootTopic
      expect(root.style).toEqual(doc.sheets[0].rootTopic.style)
      const runs = titleRuns(root.title, root.attributedTitle)
      expect(runStyle(runs[0]).color).toBe('#de4635')
      expect(runStyle(runs.at(-1)!).italic).toBe(true)
    }
  })
  it('原文局部文字跨越多行并有组合表情，保持中间未改动片段的样式', () => {
    const text = '⭐️摄影\nXmind 2027 🏞️ 新版'
    const list = reviseRuns(
      [
        { text: '开会', bold: true },
        { text: 'Xmind 2027', italic: true },
        { text: '旧的', color: '#555' },
      ],
      text,
    )
    expect(plainRuns(list)).toBe(text)
    expect(list.find((r) => r.italic)?.text).toBe('Xmind 2027')
    const paired = reviseRuns(sourceSlices, '👩🏽‍💻😄')
    expect(paired.map((r) => r.text)).toEqual(['👩🏽‍💻', '😄'])
  })
  it('旧版回读也应比较可恢复的局部文字样式', () => {
    const doc = original()
    const changed = structuredClone(doc.sheets[0])
    delete changed.rootTopic.attributedTitle
    expect(comparePresentation(doc.sheets[0], changed, false)).toContain('局部文字样式')
  })
})
