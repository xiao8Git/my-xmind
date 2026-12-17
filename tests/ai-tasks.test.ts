import { describe, it, expect } from 'vitest'
import { newDoc, newTopic, taskProgress } from '../src/core/model'
import { taskRows } from '../src/core/tasks'
import { assignTasks, checkTaskSelection, scheduleDrafts, taskSheet, taskMarkdown } from '../src/core/taskDraft'
import { proposalTree, prepare, parseProposal } from '../src/io/proposals'
import { excelWorkbook } from '../src/io/xlsx'
import { checkedArchive } from '../src/io/compatibility'
import { readDocument } from '../src/io/text'
const outline =
  '# 社区展览\n- 筹备\n  - [ ] [T1] 联系场地 [P1] [38%] @小吴 2027-02-05 ~ 2027-02-05\n- 执行\n  - [ ] [T2] 布展 [P2] [前置:T1] @小周 2027-02-06 ~ 2027-02-07\n  - [ ] [T3] 开幕 [里程碑] [前置:T1,T2] 2027-02-08'
describe('AI 排期任务的审阅和导出', () => {
  it('仅在模型输出中把矛盾的跨天里程碑标明为普通任务，保留原始时间和依赖', () => {
    const content = outline.replace('布展 [P2]', '布展 [里程碑] [P2]')
    const proposal = parseProposal(content, 'plan', { scope: 'none', refs: [], text: '' }, newDoc('测试'))
    expect(proposal.warnings.join('')).toMatch(/布展.*跨天里程碑/)
    const fields = proposalTree(proposal.answer, 'plan', '计划').fields!
    expect(fields[1]).toMatchObject({
      milestone: false,
      start: '2027-02-06',
      due: '2027-02-07',
      priority: 2,
      before: [0],
    })
    expect(fields[2]).toMatchObject({ milestone: true, before: [0, 1] })
    expect(() => proposalTree(content, 'plan', '计划')).toThrow('同一天')
  })
  it('拆解任务，保留跨阶段的前置关系、里程碑和进度，跳过周末', () => {
    const initial = proposalTree(outline, 'plan', '日程')
    expect(initial.nodes).toHaveLength(2)
    const list = initial.fields!
    expect(list[0]).toMatchObject({
      title: '联系场地',
      owner: '小吴',
      priority: 1,
      progress: 38,
      start: '2027-02-05',
      due: '2027-02-05',
      stage: '筹备',
    })
    expect(list[1].before).toEqual([0])
    expect(list[2]).toMatchObject({ milestone: true, before: [0, 1], start: '2027-02-08', due: '2027-02-08' })
    const next = scheduleDrafts(list, true)
    expect(next[1].start).toBe('2027-02-08')
    expect(next[2].due).toBe('2027-02-09')
    expect(list[1].start).toBe('2027-02-06')
    const later = scheduleDrafts(list, false)
    expect(later).toEqual(list)
    expect(() => checkTaskSelection([initial.nodes[1]])).toThrow('前置')
    const edited = [{ ...list[0], title: '先确认场地', owner: 'Mia Smith', due: '' }, list[1], list[2]]
    const md = taskMarkdown(initial.root, edited)
    expect(proposalTree(md, 'plan', '日程').fields).toEqual(edited)
  })
  it.each(['新格式', '旧格式', 'Excel'])('导出并重新读取 %s', (format) => {
    const doc = newDoc('本周')
    const sheet = doc.sheets[0]
    const dest = { sid: sheet.id, tid: sheet.rootTopic.id, title: sheet.rootTopic.title }
    const proposal = parseProposal(outline, 'plan', { scope: 'none', refs: [], text: '' }, doc)
    const next = proposalTree(outline, 'plan', '日程')
    const fields = next.fields!
    fields[1] = { ...fields[1], owner: 'Mia Smith', progress: 37, priority: 3, title: '布置展厅' }
    const edited = proposalTree(outline, 'plan', '日程', fields)
    const options = { theme: 'ink', structure: 'right' as const, tasks: fields }
    expect(() => prepare(doc, dest, 'plan', proposal, 'sheet', { ...options, omit: [0] })).toThrow('前置任务')
    const plan = prepare(doc, dest, 'plan', proposal, 'sheet', options)
    expect(doc.sheets).toHaveLength(1)
    const bytes =
      format === 'Excel'
        ? excelWorkbook([taskSheet(edited.root, edited.nodes)])
        : checkedArchive(plan.doc, format === '旧格式', plan.sid).bytes
    const file = readDocument(bytes, format === 'Excel' ? '任务.xlsx' : '计划.xmind')
    const list = taskRows(file.sheets.at(-1)!, false)
    expect(list).toHaveLength(3)
    expect(list[1]).toMatchObject({ owner: 'Mia Smith', progress: 37, priority: 'priority-3' })
    expect(list[1].node.title).toBe('布置展厅')
    expect(taskProgress(list[1].node)).toBe(37)
    expect(list[2].node.zt?.task).toMatchObject({ milestone: true, dependsOn: [list[0].node.id, list[1].node.id] })
  })
  it('单日期的计划按一天处理，待办和明确截止日期不自动补写开始日期', () => {
    const single = '- [ ] [T1] 整理反馈 [前置:无] 2027/3/3 @阿文'
    expect(proposalTree(single, 'plan', '安排').fields![0]).toMatchObject({
      title: '整理反馈',
      start: '2027-03-03',
      due: '2027-03-03',
      owner: '阿文',
    })
    expect(proposalTree(single, 'tasks', '安排').fields![0]).toMatchObject({ start: '', due: '2027-03-03' })
    expect(proposalTree('- [ ] 安排值班 [截止:2027-03-03]', 'plan', '安排').fields![0]).toMatchObject({
      start: '',
      due: '2027-03-03',
    })
    expect(proposalTree('- [ ] 安排值班（2027年3月1日 → 2027年3月3日）', 'plan', '安排').fields![0]).toMatchObject(
      { title: '安排值班', start: '2027-03-01', due: '2027-03-03' },
    )
    expect(proposalTree('- [ ] 发送 V1.3 版本至 hello@example.com', 'tasks', '安排').fields![0]).toMatchObject({
      due: '',
      owner: '',
    })
  })
  it('拒绝错误的日期、进度、循环依赖以及无效编号', () => {
    for (const item of [
      '活动 2027-02-29',
      '[T1] 测试 [前置:T8]',
      '[T1] 测试 [前置:T1]',
      '[P9] 优先级',
      '提交 [150%]',
      '评审 [里程碑] 2027-03-02 ~ 2027-03-05',
    ]) {
      expect(() => proposalTree('- [ ] ' + item, 'plan', '计划')).toThrow()
    }
    expect(() => proposalTree('- [ ] [T1] A [前置:T2]\n- [ ] [T2] B [前置:T1]', 'plan', '计划')).toThrow('循环')
    expect(() => proposalTree('- [T1] A\n- [T1] B', 'plan', '计划')).toThrow('重复')
    expect(() => assignTasks(newTopic('空'), [])).toThrow('任务数量')
  })
})

it('计划中的背景和备注保留在导图中，避免加入排期、依赖编号或任务工作表', () => {
  const content =
    '# 春季读书会\n- 书目筹备\n  - [ ] [T1] 推荐书目 [P1] @小夏 2027-02-10 ~ 2027-02-11\n- 备注\n  - 已有 12 名读者\n  - 场地\n    - 白云书屋\n- 场地就绪\n  - [ ] [T2] 检查投影 [前置:T1] [里程碑] 2027-02-15\n- 说明：本周关注场地'
  const tree = proposalTree(content, 'plan', '日程')
  expect(tree.fields!.map((f) => f.title)).toEqual(['推荐书目', '检查投影'])
  expect(tree.fields![1]).toMatchObject({ before: [0], milestone: true, due: '2027-02-15' })
  const sheet = taskSheet(tree.root, tree.nodes)
  expect(taskRows(sheet, false)).toHaveLength(2)
  expect(JSON.stringify(sheet)).not.toContain('白云书屋')
  expect(JSON.stringify(tree.root)).toContain('白云书屋')
  expect(taskRows(readDocument(excelWorkbook([sheet]), '清单.xlsx').sheets[0], false)).toHaveLength(2)
  const next = taskMarkdown(tree.root, tree.fields!)
  expect(next).toContain('白云书屋')
  expect(next).toContain('说明：本周关注场地')
  expect(proposalTree(next, 'plan', '日程').fields).toEqual(tree.fields)
  const named = proposalTree(
    '# 计划\n- 备注\n  - [ ] 补充日程\n  - 本周重点\n- 说明\n  - [T2] 复盘',
    'tasks',
    '会议',
  )
  expect(named.fields!.map((f) => f.title)).toEqual(['补充日程', '复盘'])
})
