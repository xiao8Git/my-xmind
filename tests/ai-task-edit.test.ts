import { describe, it, expect } from 'vitest'
import { newDoc, newTopic, setNote, setStyle, taskProgress, copy } from '../src/core/model'
import { collectContext, composePrompt, type AgentOptions } from '../src/core/agent'
import { children, indexTree, insert } from '../src/core/tree'
import { runJob } from '../src/io/agent'
import { reviewTaskDates } from '../src/io/reviewTask'
import { initialModel } from '../src/io/ai'
import { checkedArchive } from '../src/io/compatibility'
import { parseProposal, prepare, proposalText, reviewedChanges, standalonePreview } from '../src/io/proposals'
import {
  batchDefaults,
  currentTask,
  describeTask,
  nextTask,
  readTaskEdit,
  updateTask,
  type TaskBatch,
} from '../src/core/taskEdit'
import { readXmind } from '../src/io/xmind'
import { taskRows } from '../src/core/tasks'
import { fromTemplate } from '../src/core/templates'

const insertOptions = { theme: 'forest', structure: 'mind' as const }
const options: AgentOptions = {
  mode: 'update',
  instruction: '更新任务责任人',
  depth: 'short',
  material: '',
  language: '',
  tone: '',
}
function sample() {
  const book = newDoc('活动')
  const sheet = book.sheets[0]
  const root = sheet.rootTopic
  root.title = '读书会'
  const a = newTopic('设计海报', {
    zt: { task: { progress: 37, owner: '小王', start: '2028-02-28', due: '2028-03-02' } },
  })
  const b = newTopic('预订教室', {
    zt: { task: { progress: 0, owner: '小林', start: '2028-01-18', due: '2028-01-18', milestone: true } },
  })
  const c = newTopic('活动确认', { zt: { task: { progress: 20, dependsOn: [a.id] } } })
  a.attributedTitle = [
    { text: '设计', 'fo:color': '#3fc40e' },
    { text: '海报', 'fo:font-weight': 'bold' },
  ]
  a.customWidth = 242
  a.markers = [{ markerId: 'flag-blue' }, { markerId: 'priority-2' }, { markerId: 'task-3oct' }]
  a.labels = ['私有标签']
  a.position = { x: 212, y: 116 }
  setStyle(a, { 'svg:fill': '#edf4ff' })
  setNote(a, '不发送的备注')
  insert(root, [a, b, c])
  const context = collectContext(book, sheet.id, [], 'sheet', false)
  const dest = { sid: sheet.id, tid: root.id, title: root.title }
  const parse = (edits: unknown[]) => parseProposal(JSON.stringify({ edits }), 'update', context, book)
  return { book, sheet, root, a, b, c, context, dest, parse }
}
function task(target: number, fields: unknown, after?: number[]) {
  return { target, op: 'task', fields, after }
}

describe('现有任务的 AI 修改', () => {
  it('任务信息独立授权，不读取备注、成员评论和标签，平移不把隐含的旧日期送进对话', () => {
    const { book, sheet, context, parse } = sample()
    const withFacts = collectContext(book, sheet.id, [], 'sheet', true, false, true)
    expect(context.text).not.toMatch(/小王|2028|私有|37%/)
    const job = composePrompt(options, withFacts)
    expect(job.user).toContain('小王')
    expect(job.user).toContain('37%')
    expect(job.user).toContain('优先级 P2')
    expect(job.user).toContain('里程碑')
    expect(job.user).not.toMatch(/私有标签|不发送的备注/)
    expect(job.system).toContain('shiftDue')
    const reply = proposalText(parse([task(2, { shiftDays: 2 })]))
    expect(reply).toContain('推迟2 天')
    expect(reply).not.toMatch(/2028|小王/)
  })
  it('分别移动整段排期、截止日和单日里程碑，支持闰日和跨年', () => {
    const { a, b } = sample()
    expect(nextTask(a, { shiftDays: 1 })).toMatchObject({ start: '2028-02-29', due: '2028-03-03', progress: 37 })
    expect(nextTask(a, { shiftDue: -1 })).toMatchObject({ start: '2028-02-28', due: '2028-03-01' })
    expect(nextTask(b, { shiftDue: -20 })).toMatchObject({ start: '2027-12-29', due: '2027-12-29' })
    expect(nextTask(b, { start: '2028-03-06' })).toMatchObject({ start: '2028-03-06', due: '2028-03-06' })
    expect(() => nextTask(a, { milestone: true })).toThrow('指定日期')
    expect(() => nextTask(a, { due: '2027-02-29' })).toThrow('有效日期')
    expect(() => nextTask(a, { start: '2028-05-31' })).toThrow('截止')
    expect(() => nextTask(a, { shiftDays: 1, shiftDue: -1 })).toThrow('平移')
    expect(() => nextTask(a, { shiftDays: 1, due: '2028-05-31' })).toThrow('平移')
  })
  it('对输入限定字段与数值范围，拒绝混入链接、任意属性、原始编号及隐式清空', () => {
    expect(readTaskEdit({ owner: ' 小李 ', priority: 'p3', progress: '47%' })).toEqual({
      owner: '小李',
      priority: 3,
      progress: 47,
    })
    expect(describeTask({ shiftDays: -2, progress: 0 })).toContain('进度 0%')
    for (const value of [
      { owner: '' },
      { milestone: 0 },
      { progress: null },
      { progress: 2.4 },
      { progress: 101 },
      { priority: 8 },
      { due: 'tomorrow' },
      { shiftDays: 10000 },
      { href: 'file:///private' },
      { dependsOn: ['x'] },
      JSON.parse('{"__proto__":{"extra":1}}'),
      false,
      [],
    ])
      expect(() => readTaskEdit(value)).toThrow()
  })
  it('拒绝跨范围与循环依赖，有效的其他建议仍然可选。撤掉一个字段也会重新校验', () => {
    const { book, dest, parse } = sample()
    const proposal = parse([
      task(2, {}, [4]),
      task(3, { priority: 1 }, [2]),
      task(4, {}, [3]),
      task(4, {}, [99]),
      { op: 'rename', target: 2, text: '替换' },
    ])
    expect(proposal.warnings.join('')).toContain('循环')
    expect(proposal.changes).toHaveLength(2)
    const result = prepare(book, dest, 'update', proposal, 'changes', insertOptions)
    const [a, b, c] = children(result.doc.sheets[0].rootTopic)
    expect(b.zt?.task?.dependsOn).toEqual([a.id])
    expect(c.zt?.task?.dependsOn).toEqual([a.id, b.id])
    const dates = parse([task(2, { start: '2028-04-30', due: '2028-05-10' })])
    dates.changes[0].omitFields = ['due']
    expect(() =>
      prepare(
        book,
        dest,
        'update',
        { ...dates, changes: reviewedChanges(dates.changes, []) },
        'changes',
        insertOptions,
      ),
    ).toThrow('截止')
    expect(children(book.sheets[0].rootTopic)[0].title).toBe('设计海报')
  })
  it('暂停中的任务只改负责人时保留暂停标记。明确修改进度才能恢复', () => {
    const { a, root } = sample()
    a.markers = [{ markerId: 'task-pause' }]
    const index = indexTree(root)
    updateTask(a, { owner: '张老师' }, index)
    expect(a.markers).toEqual([{ markerId: 'task-pause' }])
    expect(taskProgress(a)).toBe(37)
    updateTask(a, { progress: 37 }, index)
    expect(a.markers).toEqual([{ markerId: 'task-3oct' }])
  })
  it.each([false, true])('逐字段采纳，在 .xmind 里保存，不改原样式和未选择的内容，旧版 %s', (old) => {
    const { book, dest, a, b, c, sheet, parse } = sample()
    const proposal = parse([
      task(2, { owner: '小夏', shiftDays: 2, progress: 60, priority: 1 }),
      task(3, { progress: 100 }),
      task(4, { priority: 7 }),
    ])
    proposal.changes[0].omitFields = ['priority']
    const selected = { ...proposal, changes: reviewedChanges(proposal.changes, [2]) }
    const next = prepare(book, dest, 'update', selected, 'changes', insertOptions)
    const saved = checkedArchive(next.doc, old, sheet.id)
    const result = readXmind(saved.bytes, '进度更新.xmind')
    const [first, second, last] = children(result.sheets[0].rootTopic)
    expect([first.id, second.id, last.id]).toEqual([a.id, b.id, c.id])
    expect(currentTask(first)).toMatchObject({
      progress: 60,
      priority: 2,
      owner: '小夏',
      start: '2028-03-01',
      due: '2028-03-04',
    })
    expect(first.position).toEqual(a.position)
    expect(first.customWidth).toEqual(a.customWidth)
    expect(first.attributedTitle).toEqual(a.attributedTitle)
    expect(first.style?.properties?.['svg:fill']).toBe('#edf4ff')
    expect(first.markers?.map((m) => m.markerId)).toEqual(['flag-blue', 'priority-2', 'task-5oct'])
    expect(currentTask(second)).toEqual({ ...currentTask(b), progress: 100 })
    expect(currentTask(last)).toEqual(currentTask(c))
    expect(last.zt?.task?.dependsOn).toEqual([first.id])
    expect(taskProgress(a)).toBe(37)
  })
  it('副本改任务后自动重连前置任务，原始扩展与标记保留', () => {
    const { book, dest, sheet, parse, a } = sample()
    a.extensions = [
      {
        provider: 'org.xmind.ui.task',
        content: {
          progress: 0.37,
          assignee: '小王',
          start: '2028-02-28',
          due: '2028-03-02',
          customField: { foo: 1 },
        },
      },
    ]
    const original = copy(sheet)
    const p = parse([task(2, { progress: 100 }), task(3, {}, [2])])
    const next = prepare(book, dest, 'update', p, 'changes', { ...insertOptions, asCopy: true })
    expect(next.doc.sheets[0]).toEqual(original)
    const only = standalonePreview(next)
    const out = readXmind(checkedArchive(only, false, next.sid).bytes, '副本.xmind')
    const [first, b, c] = children(out.sheets[0].rootTopic)
    expect(first.id).not.toBe(a.id)
    expect(first.extensions).toMatchObject([{ content: { progress: 1, customField: { foo: 1 } } }])
    expect(b.zt?.task?.dependsOn).toEqual([first.id])
    expect(c.zt?.task?.dependsOn).toEqual([first.id])
  })
  it('离线条件筛选只更新未完成的已排期任务，可切换到手动选中主题', async () => {
    const base = fromTemplate(1),
      sheet = base.sheets[0],
      node = sheet.rootTopic
    const old = taskRows(sheet, false)
    const selected = children(node)[1]
    const context = collectContext(base, sheet.id, [selected.id], 'sheet', false)
    const run = (batch: TaskBatch) =>
      runJob(
        {
          base,
          node,
          context,
          options: { ...options, instruction: '', batch },
          config: initialModel,
          previous: [],
        },
        new AbortController().signal,
        () => {},
      )
    const proposal = await run(batchDefaults)
    expect(proposal.changes).toHaveLength(old.filter((r) => r.progress !== 100).length)
    const next = prepare(
      base,
      { sid: sheet.id, tid: node.id, title: node.title },
      'update',
      proposal,
      'changes',
      insertOptions,
    )
    expect(taskRows(next.doc.sheets[0], false).filter((r) => r.progress === 100)).toEqual(
      old.filter((r) => r.progress === 100),
    )
    const manual = await run({ field: 'owner', filter: 'chosen', value: '小张' })
    expect(manual.changes).toHaveLength(1)
    expect(manual.changes[0].target?.tid).toBe(selected.id)
    expect(manual.changes[0].task?.owner).toBe('小张')
  })
})

describe('任务变更清单核对', () => {
  it('兼容模型把平移天数放到 fields 旁边，拒绝冲突的相对日期', () => {
    const { parse } = sample()
    expect(parse([{ ...task(2, { owner: '小高' }), shiftDue: 4 }]).changes[0].task).toEqual({
      owner: '小高',
      shiftDue: 4,
    })
    expect(parse([{ ...task(2, { shiftDays: 3 }), shiftDays: -1 }]).warnings.join('')).toContain('冲突')
    expect(parse([{ ...task(2, { due: '2028-03-05' }), shiftDays: 4 }]).changes).toHaveLength(0)
  })
  it('以提议清单为准，只对唯一明确的任务补充遗漏的自然日偏移，不读取备注', () => {
    const { parse, context, book } = sample()
    const preview = parse([task(2, { owner: '林老师' }), task(3, { progress: 100 })])
    preview.answer = '已执行所有任务，日期已更新。'
    const result = reviewTaskDates(
      preview,
      '请将设计海报改由林老师负责，起止日期整体推迟两天。预订教室完成。',
      context,
      book,
      true,
    )
    expect(result.changes[0].task).toEqual({ owner: '林老师', shiftDays: 2 })
    expect(result.changes[1].task).toEqual({ progress: 100 })
    expect(result.warnings[0]).toContain('模型遗漏')
    expect(proposalText(result)).not.toMatch(/2028|已执行|小王|不发送/)
    expect(
      reviewTaskDates(parse([task(2, { priority: 1 })]), '设计海报截止日延后一周', context, book, true).changes[0]
        .task,
    ).toMatchObject({ shiftDue: 7 })
    const invalid = reviewTaskDates(
      parse([task(2, { priority: 1 })]),
      '设计海报截止日提前一周',
      context,
      book,
      true,
    )
    expect(invalid.changes[0].task).toEqual({ priority: 1 })
    expect(invalid.warnings.join('')).toContain('核对')
  })
  it('不从疑问、工作日、否定、混合指令或聊天中的描述推断日期，不覆盖显式日期', () => {
    const { parse, context, book } = sample()
    for (const instruction of [
      '设计海报整体推迟三天可以吗？',
      '设计海报整体推迟三个工作日',
      '设计海报不要整体推迟三天',
      '设计海报和预订教室整体提前三天',
      '如果设计海报截止日推迟两天',
      '设计海报整体推迟三天。预订教室整体提前两天。',
    ]) {
      const result = reviewTaskDates(parse([task(2, { owner: '夏' })]), instruction, context, book, true)
      expect(result.changes[0].task).toEqual({ owner: '夏' })
    }
    expect(
      reviewTaskDates(parse([task(2, { owner: '夏' })]), '设计海报整体推迟三天', context, book, false).changes[0]
        .task,
    ).toEqual({ owner: '夏' })
    const changed = reviewTaskDates(
      parse([task(2, { shiftDays: 4 })]),
      '设计海报整体推迟三天',
      context,
      book,
      true,
    )
    expect(changed.changes[0].task).toEqual({ shiftDays: 4 })
    expect(changed.warnings.join('')).toContain('核对')
  })
  it('全部取消一项的字段时忽略该项，其它任务仍然可以确认', () => {
    const { parse } = sample()
    const proposal = parse([task(2, { priority: 1 }, [3]), task(3, { progress: 100 })])
    proposal.changes[0].omitFields = ['priority']
    expect(reviewedChanges(proposal.changes, [])).toHaveLength(2)
    proposal.changes[0].excluded = [3]
    expect(reviewedChanges(proposal.changes, [])).toEqual([proposal.changes[1]])
  })
})
