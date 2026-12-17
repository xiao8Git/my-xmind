import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { type Doc, type Topic, newDoc, newTopic, newSheet, setStyle, setNote, noteOf } from '../src/core/model'
import { indexTree, children, insert } from '../src/core/tree'
import {
  type AgentMode,
  type Context,
  collectContext,
  citations,
  type AgentOptions,
  composePrompt,
} from '../src/core/agent'
import { editor } from '../src/core/editor'
import { taskRows } from '../src/core/tasks'
import { applyReview } from '../src/ui/AiResult'
import {
  type Destination,
  prepare,
  parseProposal,
  proposalTree,
  jsonReply,
  type ApplyAs,
} from '../src/io/proposals'
import { runJob, type AgentJob, splitSections, conversation, planRequests } from '../src/io/agent'
import { initialModel } from '../src/io/ai'
import { readXmind, writeXmind } from '../src/io/xmind'
import { checkedArchive } from '../src/io/compatibility'
import { decode, unpack } from '../src/io/archive'
import { sameBytes } from '../src/io/preserve'

function sample() {
  const doc = newDoc('匿名', newSheet('本周', '读书会'))
  const root = doc.sheets[0].rootTopic
  const a = newTopic('选书', {
    href: 'https://example.org/private',
    labels: ['公开'],
    position: { x: 180, y: 50 },
    customWidth: 180,
  })
  setStyle(a, { 'svg:fill': '#fed400', 'fo:font-weight': 'bold' })
  setNote(a, '内部备注')
  a.comments = [{ id: 'x', content: '不发送评论', author: '某某' }]
  a.zt = { task: { owner: '李明', due: '2027-01-01' } }
  const b = newTopic('投票'),
    c = newTopic('主持')
  insert(root, [a, b, c])
  doc.sheets.push(newSheet('未公开画布', '未公开内容'))
  return { doc, root, a, b, c }
}
const defaults = { theme: 'aurora', structure: 'mind' as const }
function references(doc: Doc, scope: 'branch' | 'book' = 'branch') {
  const sheet = doc.sheets[0]
  const dest: Destination = { sid: sheet.id, tid: sheet.rootTopic.id, title: sheet.rootTopic.title }
  return { dest, context: collectContext(doc, dest.sid, [], scope, false) }
}
const options = (mode: AgentMode, material = ''): AgentOptions => ({
  mode,
  instruction: '',
  material,
  language: '英语',
  tone: '简洁',
  depth: 'normal',
})
function setup(doc: Doc, mode: AgentMode, source: unknown, as: ApplyAs = 'changes') {
  const { dest, context } = references(doc)
  const parsed = parseProposal(typeof source === 'string' ? source : JSON.stringify(source), mode, context, doc)
  return prepare(doc, dest, mode, parsed, as, defaults)
}
function job(doc: Doc, mode: AgentMode, context: Context): AgentJob {
  return {
    options: options(mode),
    config: initialModel,
    context,
    node: doc.sheets[0].rootTopic,
    base: doc,
    previous: [],
  }
}
describe('AI 读取范围与修改安全', () => {
  it('只发送所选分支，默认排除评论、样式、资源地址和其他画布，支持用编号回到原文', () => {
    const { doc, a } = sample()
    const sid = doc.sheets[0].id
    const scope = collectContext(doc, sid, [a.id], 'branch', false)
    expect(scope.refs).toHaveLength(1)
    const payload = composePrompt(options('summary'), scope).user
    expect(payload).toContain('选书')
    for (const secret of ['投票', '内部备注', '李明', 'private', '未公开', '某某', a.id, 'fed400'])
      expect(payload).not.toContain(secret)
    const extended = collectContext(doc, sid, [a.id], 'topic', true)
    expect(extended.text).toContain('内部备注')
    expect(extended.text).toContain('李明')
    expect(extended.text).not.toContain('不发送评论')
    expect(collectContext(doc, sid, [], 'none').text).toBe('')
    expect(collectContext(doc, sid, [], 'book').text).toContain('未公开内容')
    expect(citations('来源 [1]、【1】、[999]', scope)).toEqual([scope.refs[0]])
  })
  it('拒绝自造编号、删除指令、重复修改、同名伪造和跨画布连线', () => {
    const { doc } = sample()
    const { context } = references(doc, 'book')
    const parsed = parseProposal(
      JSON.stringify({
        edits: [
          { op: 'delete', target: 2, text: '删除' },
          { op: 'link', target: 5, to: 2, text: '跨画布' },
          { op: 'rename', target: 2, text: '推荐书单', style: { x: 100 } },
          { op: 'rename', target: 2, text: '重复' },
          { op: 'append', target: 9999, text: '未知节点' },
          { op: 'append', target: '选书', text: '名称不唯一' },
          { op: '__proto__', target: 2, text: '无效属性' },
        ],
      }),
      'chat',
      context,
      doc,
    )
    expect(parsed.changes).toHaveLength(1)
    expect(parsed.warnings[0]).toContain('6 项')
    expect(parsed.changes[0].text).toBe('推荐书单')
    expect(parsed.changes[0]).not.toHaveProperty('style')
    expect(() => jsonReply('{"titles": [')).toThrow()
  })
  it('选择性重组并追加内容，保留节点与关系，跨越原外框的建议被过滤', () => {
    const { doc, a, b, c, root } = sample()
    const sheet = doc.sheets[0]
    root.boundaries = [{ class: 'boundary', id: 'frame', range: '(0,1)', title: '准备' }]
    sheet.relationships = [
      {
        class: 'relationship',
        id: 'rel1',
        end1Id: b.id,
        end2Id: c.id,
        controlPoints: { 0: { angle: 0.22, amount: 0.39 } },
      },
    ]
    const { dest, context } = references(doc)
    const input = {
      edits: [
        { op: 'group', target: 1, members: [2, 4], text: '会拆开外框' },
        { op: 'group', target: 1, members: [2, 3], text: '前期' },
        { op: 'note', target: 2, text: '已联系图书馆' },
        { op: 'append', target: 2, text: '- [书单](file:///not-allowed)\n  - 收集推荐' },
        { op: 'link', target: 2, to: 4, text: '确认主题' },
        { op: 'link', target: 4, to: 3, text: '已有关系' },
      ],
    }
    const parsed = parseProposal(JSON.stringify(input), 'chat', context, doc)
    expect(parsed.changes).toHaveLength(4)
    const next = prepare(doc, dest, 'chat', parsed, 'changes', defaults)
    expect(children(root)).toHaveLength(3)
    const updated = next.doc.sheets[0]
    expect(children(updated.rootTopic).map((n) => n.title)).toEqual(['前期', '主持'])
    expect(updated.rootTopic.boundaries?.[0].range).toBe('(0,0)')
    const original = indexTree(updated.rootTopic).get(a.id)!.node
    expect(original.style).toEqual(a.style)
    expect(original.href).toBe(a.href)
    expect(original.position).toEqual(a.position)
    expect(original.comments).toEqual(a.comments)
    expect(noteOf(original)).toBe('内部备注\n\n已联系图书馆')
    expect(children(original)[0].href).toBeUndefined()
    expect(updated.relationships).toHaveLength(2)
    expect(updated.relationships![0]).toEqual(sheet.relationships[0])
    expect(() => checkedArchive(next.doc, false, next.sid)).not.toThrow()
  })
  it('整次应用支持撤销，画布变化后旧预览不可再覆盖，只读不允许写入', () => {
    const { doc } = sample()
    editor.open(doc)
    const preview = setup(doc, 'translate', { titles: [{ n: 2, text: 'Book selection' }] })
    expect(editor.get().doc).toBe(doc)
    expect(applyReview(doc, preview)).toBe(true)
    expect(children(editor.sheet.rootTopic)[0].title).toBe('Book selection')
    expect(editor.get().history).toBe(1)
    expect(() => applyReview(doc, preview)).toThrow('发生变化')
    editor.history()
    expect(editor.get().doc).toBe(doc)
    editor.patch({ readonly: true })
    expect(applyReview(doc, preview)).toBe(false)
    expect(editor.get().doc).toBe(doc)
    editor.open(newDoc())
  })
  it('完整解析拆解计划的起止时间、负责人和任务进度，拒绝倒置日期', () => {
    const { doc } = sample()
    const { doc: after, sid } = setup(
      doc,
      'plan',
      '# 活动计划\n- 准备\n  - [ ] 准备会场 @小林 2027-01-11 ~ 2027-01-13\n  - [ ] 发布通知 @阿梅 2027-01-14',
      'sheet',
    )
    const tasks = taskRows(after.sheets.at(-1)!, false)
    expect(tasks[0]).toMatchObject({ owner: '小林', start: '2027-01-11', due: '2027-01-13', progress: 0 })
    expect(tasks[1]).toMatchObject({ owner: '阿梅', due: '2027-01-14' })
    expect(tasks[0].node.title).toBe('准备会场')
    expect(() => proposalTree('- [ ] 准备 2027-01-12 ~ 2027-01-11', 'plan', '任务')).toThrow('日期')
    expect(() => checkedArchive(after, false, sid)).not.toThrow()
  })
  it('勾选分支、设置结构和主题，保留资料于新中心备注', () => {
    const { doc } = sample()
    const { context, dest } = references(doc)
    const proposal = parseProposal('# 第一期\n- 甲\n  - A\n- 乙\n- 丙', 'map', context, doc)
    const { doc: out } = prepare(doc, dest, 'map', proposal, 'sheet', {
      theme: 'ink',
      structure: 'right',
      omit: [1],
      keepMaterial: '这是一段原文。',
    })
    const sheet = out.sheets.at(-1)!
    expect(sheet.rootTopic.structureClass).toContain('logic.right')
    expect(sheet.zt?.theme).toBe('ink')
    expect(noteOf(sheet.rootTopic)).toBe('这是一段原文。')
    expect(children(sheet.rootTopic).map((t) => t.title)).toEqual(['甲', '丙'])
    expect(out.sheets[0]).toBe(doc.sheets[0])
  })
  it('分段保持 Unicode 正确、可预知请求次数并隔离多轮问答', async () => {
    const text = 'A'.repeat(499) + '🌳' + '长文。'.repeat(800)
    const chunks = splitSections(text, 500)
    expect(chunks.join('')).toBe(text)
    expect(chunks.some((part) => /[\ud800-\udbff]$/.test(part))).toBe(false)
    const { doc } = sample()
    const batch = job(doc, 'summary', references(doc).context)
    batch.config = { engine: 'compatible', model: 'test', endpoint: 'https://service.example', key: '' }
    batch.options.material = text.repeat(8)
    expect(planRequests(batch).count).toBe(3)
    const mock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        async () => new Response(JSON.stringify({ choices: [{ message: { content: '一段摘要' } }] })),
      )
    expect((await runJob(batch, new AbortController().signal, () => {})).answer).toBe('一段摘要')
    expect(mock).toHaveBeenCalledTimes(3)
    expect(
      conversation(
        [
          { question: '早期问题过长'.repeat(10), answer: '之前回答' },
          { question: '最近问题', answer: '最近回答' },
        ],
        10,
      ),
    ).toHaveLength(2)
  })
  it('按批次改写大量标题，完整保留跨批编号', async () => {
    const { doc, root } = sample()
    insert(
      root,
      Array.from({ length: 90 }, (_, i) => newTopic('主题' + i)),
    )
    const request = job(doc, 'polish', references(doc).context)
    request.config = { engine: 'compatible', model: 'test', endpoint: 'https://service.example', key: '' }
    const plan = planRequests(request)
    expect(plan.groups).toHaveLength(3)
    let n = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      const titles = plan.groups[n++].refs.map((r) => ({ n: r.n, text: '新的' + r.title }))
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ titles }) } }] }))
    })
    const changed = await runJob(request, new AbortController().signal, () => {})
    expect(changed.changes).toHaveLength(94)
    expect(changed.changes.at(-1)?.target?.tid).toBe(children(root).at(-1)?.id)
  })
})
describe('AI 结果的 Xmind 文件兼容性', () => {
  for (const file of [
    'xmind-embed-viewer/test-1',
    'xmind-embed-viewer/test-2',
    'legacy',
    'xmind-sdk-xml/xmind_native_elements',
  ]) {
    it('只修改选中标题时保留原格式、位置、样式文件与无关资源 · ' + file, () => {
      const input = new Uint8Array(readFileSync('tests/fixtures/' + file + '.xmind'))
      const doc = readXmind(input, 'sample.xmind')
      const topic: Topic = children(doc.sheets[0].rootTopic)[0]
      const target = setup(doc, 'polish', { titles: [{ n: 2, text: '修改标题' }] })
      const { bytes } = checkedArchive(target.doc, doc.source === 'classic', target.sid)
      const again = readXmind(bytes, 'sample.xmind')
      const actual = indexTree(again.sheets[0].rootTopic).get(topic.id)?.node
      expect(actual?.title).toBe('修改标题')
      expect(actual?.style).toEqual(topic.style)
      expect(actual?.position).toEqual(topic.position)
      const old = unpack(input),
        after = unpack(bytes)
      const content = doc.source === 'modern' ? 'content.json' : 'content.xml'
      expect(decode(after[content])).toContain('修改标题')
      for (const key of Object.keys(old))
        if (key !== content) expect(sameBytes(after[key], old[key]), key).toBe(true)
    })
    it('生成新图并向原分支加入带任务的内容后能够原格式回存 · ' + file, () => {
      const input = new Uint8Array(readFileSync('tests/fixtures/' + file + '.xmind'))
      const doc = readXmind(input, 'sample.xmind')
      const changed = setup(doc, 'tasks', '- [ ] 提交选题 @小李 2027-01-01', 'children')
      const next = setup(changed.doc, 'map', '# 编辑计划\n- 收集想法\n  - 读者意见\n  - 内部讨论\n- 评估', 'sheet')
      const { bytes } = checkedArchive(next.doc, doc.source === 'classic', next.sid)
      const again = readXmind(bytes, 'again.xmind')
      expect(again.sheets).toHaveLength(doc.sheets.length + 1)
      expect(children(again.sheets[0].rootTopic).at(-1)?.zt?.task?.owner).toBe('小李')
      expect(sameBytes(writeXmind(again), bytes)).toBe(true)
    })
  }
})
