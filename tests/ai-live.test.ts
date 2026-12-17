// Explicitly opt in with npm run test:ai. This uses no keys, files, downloads
// or saved user preferences. The service and model must already be running.
import { describe, it, expect } from 'vitest'
import { newDoc, newTopic, setNote, setStyle } from '../src/core/model'
import { collectContext, citations, type AgentMode, titleMode } from '../src/core/agent'
import { defaultConfig, listModels, validateConfig } from '../src/io/ai'
import { runJob, type AgentJob } from '../src/io/agent'
import { parseProposal, prepare } from '../src/io/proposals'
import { checkedArchive } from '../src/io/compatibility'
import { describeArt, generateIllustration } from '../src/io/art'
import { readCues } from '../src/core/captions'
import { summarizeCaptions } from '../src/io/youtube'
import { parseXml } from '../src/io/xml'
import { decode } from '../src/io/archive'
import { taskRows } from '../src/core/tasks'

describe.runIf(process.env.ZHITU_TEST_AI === '1')('可选的真实本机模型验证', () => {
  const base = newDoc('虚构测试')
  const sheet = base.sheets[0],
    node = sheet.rootTopic
  node.title = '春季读书会'
  node.children = {
    attached: ['推荐书目', '评选书目', '布置场地', '检查投影', '现场拍照', '归档照片'].map((t) => newTopic(t)),
  }
  const first = node.children.attached![0]
  setNote(first, '小夏负责推荐书目，已确定 12 名读者，活动地点为白云书屋。')
  setStyle(first, { 'fo:font-size': '18pt', 'svg:fill': '#fff3db' })
  const signal = new AbortController().signal
  const dest = { sid: sheet.id, tid: node.id, title: node.title }
  it('主题配图提示词和静态插画', async () => {
    const config = defaultConfig('lmstudio')
    const [choice] = await listModels(config, signal)
    expect(choice.loaded).toBe(true)
    config.model = choice.name
    const prompt = await describeArt('社区读书会，一本打开的蓝色书', '手账贴纸', signal, config)
    expect(prompt).toContain('书')
    const picture = await generateIllustration(prompt, '手账贴纸', signal, config)
    const text = decode(picture)
    expect(parseXml(text).querySelectorAll('path,circle,rect,ellipse,polygon').length).toBeGreaterThan(1)
    expect(text).not.toMatch(/script|foreignObject|onload|href=/)
  }, 180000)
  const cases: [AgentMode, string][] = [
    ['chat', '只给“推荐书目”新增两个子主题，列出两种推荐途径。不要更改任何其他内容。'],
    ['translate', '将全部 7 个标题译为英语'],
    ['organize', '将这六个直接子主题依次分成选书、会场和影像三组，每组两项。'],
    ['ask', '有多少名读者？请在回答中引用来源编号。'],
    ['tasks', '请仅从下面的材料中提取待办。小周负责在 2027-03-01 前提交海报。'],
    ['plan', '安排 2027-02-10 到 2027-02-15 的筹备工作，两阶段，每阶段两个任务，给出计划开始和结束日期。'],
  ]
  for (const [mode, instruction] of cases)
    it(
      mode,
      async () => {
        const config = defaultConfig('lmstudio')
        const choices = await listModels(config, signal)
        expect(choices[0]?.loaded).toBe(true)
        const job: AgentJob = {
          options: { mode, instruction, depth: 'short', tone: '', language: '英语', material: '' },
          node,
          base,
          previous: [],
          context: collectContext(base, sheet.id, [], mode === 'tasks' ? 'none' : 'branch', true, titleMode(mode)),
          config: validateConfig({ ...config, model: choices[0].name }),
        }
        const output = await runJob(job, signal, (p) => expect(p.text ?? '').not.toContain('<think>'))
        const options = { theme: 'aurora', structure: 'mind' as const }
        if (mode === 'plan') expect(output.warnings.every((w) => w.includes('跨天里程碑'))).toBe(true)
        else expect(output.warnings).toEqual([])
        if (mode === 'ask') {
          expect(output.answer).toContain('12')
          expect(citations(output.answer, job.context).map((r) => r.n)).toContain(2)
          return
        }
        const draft = prepare(
          base,
          dest,
          mode,
          output,
          output.kind === 'changes' ? 'changes' : 'children',
          options,
        )
        const updated = draft.doc.sheets[0]
        if (mode === 'chat') {
          expect(output.changes.map((v) => v.op)).toEqual(['append'])
          expect(updated.rootTopic.children!.attached![0].children!.attached).toHaveLength(2)
        }
        if (mode === 'organize') expect(updated.rootTopic.children?.attached).toHaveLength(3)
        if (mode === 'translate') {
          expect(output.changes).toHaveLength(7)
          expect(updated.rootTopic.title).toMatch(/book|read/i)
          expect(updated.rootTopic.children!.attached![0].style).toEqual(first.style)
        }
        if (mode === 'tasks' || mode === 'plan') {
          const rows = taskRows(updated, false)
          expect(rows.length).toBeGreaterThan(0)
          if (mode === 'tasks') expect(rows[0]).toMatchObject({ owner: '小周', due: '2027-03-01' })
          if (mode === 'plan') {
            expect(
              rows.every((r) => r.start && r.due && r.start <= r.due),
              output.answer,
            ).toBe(true)
          }
        }
        for (const old of [false, true]) checkedArchive(draft.doc, old, draft.sid)
      },
      245000,
    )
  it.each(['map', 'ideas'] as const)(
    '模板和头脑风暴实际生成 %s',
    async (mode) => {
      const local = defaultConfig('lmstudio')
      const [model] = await listModels(local, signal)
      expect(model?.loaded).toBe(true)
      const job: AgentJob = {
        options: {
          mode,
          instruction: '为春季读书会设计活动内容',
          depth: 'short',
          tone: '',
          language: '简体中文',
          material: '',
          ...(mode === 'map' ? { template: 8 } : { cards: true, style: 'reverse' as const }),
        },
        node,
        base,
        previous: [],
        context: collectContext(base, sheet.id, [], mode === 'map' ? 'none' : 'topic', false),
        config: validateConfig({ ...local, model: model.name }),
      }
      const output = await runJob(job, signal, () => {})
      const draft = prepare(base, dest, mode, output, mode === 'map' ? 'sheet' : 'cards', {
        theme: 'aurora',
        structure: 'grid',
        template: mode === 'map' ? 8 : undefined,
      })
      if (mode === 'map') {
        const root = draft.doc.sheets.at(-1)!.rootTopic
        expect(root.children?.attached).toHaveLength(4)
        expect(root.children?.attached?.[0].title).toContain('优势')
      } else {
        expect(draft.doc.sheets[0].rootTopic.children?.detached?.length).toBeGreaterThan(1)
      }
      for (const old of [false, true]) checkedArchive(draft.doc, old, draft.sid)
    },
    245000,
  )
  it.each(['update', 'chat'] as const)(
    '更新已有日程 %s',
    async (mode) => {
      const base = newDoc('任务调整测试')
      const root = base.sheets[0].rootTopic
      root.title = '读书会筹备'
      root.children = {
        attached: [
          newTopic('设计海报', {
            zt: { task: { owner: '小王', progress: 25, start: '2027-04-01', due: '2027-04-03' } },
          }),
          newTopic('预订教室', {
            zt: { task: { owner: '小赵', progress: 50, start: '2027-03-20', due: '2027-03-23' } },
          }),
        ],
      }
      const local = defaultConfig('lmstudio')
      const [choice] = await listModels(local, signal)
      const sid = base.sheets[0].id
      const context = collectContext(base, sid, [], 'sheet', false)
      const request: AgentJob = {
        config: validateConfig({ ...local, model: choice.name }),
        node: root,
        base,
        previous: [],
        context,
        options: {
          mode,
          instruction:
            '请只修改现有任务。设计海报的整体排期向后推迟 2 天，负责人改为小夏。预订教室改为已完成。不要更改其他字段。',
          depth: 'short',
          language: '简体中文',
          tone: '',
          material: '',
        },
      }
      const output = await runJob(request, signal, () => {})
      const next = prepare(base, { sid, tid: root.id, title: root.title }, mode, output, 'changes', {
        theme: 'aurora',
        structure: 'mind',
      })
      expect(output.changes.map((c) => c.op)).toEqual(['task', 'task'])
      const [first, second] = taskRows(next.doc.sheets[0], false)
      expect(first, JSON.stringify(output.changes)).toMatchObject({
        start: '2027-04-03',
        due: '2027-04-05',
        owner: '小夏',
        progress: 25,
      })
      expect(second, JSON.stringify(output.changes)).toMatchObject({
        start: '2027-03-20',
        due: '2027-03-23',
        owner: '小赵',
        progress: 100,
      })
      for (const old of [true, false]) checkedArchive(next.doc, old, sid)
    },
    180000,
  )
  it('套用原图根据参考材料填写新标题，保留分段样式', async () => {
    const local = defaultConfig('lmstudio')
    const [model] = await listModels(local, signal)
    expect(model?.loaded).toBe(true)
    const copy = newDoc('套用原图')
    const template = copy.sheets[0]
    const original = template.rootTopic
    original.title = '春季读书会'
    original.attributedTitle = [
      { text: '春季', 'fo:color': '#e25233' },
      { text: '读书会', 'fo:font-weight': 'bold' },
    ]
    original.children = { attached: ['书目推荐', '现场阅读', '记录心得'].map((t) => newTopic(t)) }
    const job: AgentJob = {
      options: {
        mode: 'adapt',
        instruction: '为下面的活动换一套相应标题，中心的两段依次写季节、活动名，严格保留 parts。',
        depth: 'short',
        tone: '',
        language: '简体中文',
        material: '夏季摄影展，流程依次为征集照片、作品展示、观众点评。',
      },
      node: original,
      base: copy,
      previous: [],
      context: collectContext(copy, template.id, [], 'sheet', false, true),
      config: validateConfig({ ...local, model: model.name }),
    }
    const output = await runJob(job, signal, () => {})
    expect(output.warnings).toEqual([])
    const draft = prepare(
      copy,
      { sid: template.id, tid: original.id, title: original.title },
      'adapt',
      output,
      'changes',
      { theme: 'aurora', structure: 'grid' },
    )
    const changed = draft.doc.sheets.at(-1)!.rootTopic
    expect(draft.doc.sheets).toHaveLength(2)
    expect(draft.doc.sheets[0]).toBe(template)
    expect(changed.title).toContain('摄影')
    expect(changed.attributedTitle).toMatchObject([
      { text: '夏季', 'fo:color': '#e25233' },
      { 'fo:font-weight': 'bold' },
    ])
    expect(changed.children?.attached).toHaveLength(3)
    for (const old of [false, true]) checkedArchive(draft.doc, old, draft.sid)
  }, 245000)
  it.each(['移动', '排序', '合并'] as const)(
    '结构调整 · %s',
    async (kind) => {
      const config = defaultConfig('lmstudio')
      const [choice] = await listModels(config, signal)
      const doc = newDoc('虚构案例')
      const [s] = doc.sheets
      const root = s.rootTopic
      root.title = '读书会'
      const leaves = ['归档', '选书', '交流', '整理相片'].map((title) => newTopic(title))
      if (kind === '合并') leaves[3].title = '归档'
      root.children = { attached: leaves }
      const mode = kind === '合并' ? 'merge' : 'chat'
      const instruction =
        kind === '合并'
          ? '只合并两个标题相同的归档主题。'
          : kind === '移动'
            ? '把“整理相片”这一整个主题移动到“归档”下面。仅做一次 move，不得新增主题。'
            : '只调整四个一级分支的排序，依次为选书、交流、整理相片、归档。'
      const output = await runJob(
        {
          options: { mode, instruction, depth: 'short', tone: '', language: '简体中文', material: '' },
          node: root,
          base: doc,
          previous: [],
          context: collectContext(doc, s.id, [], 'sheet', false),
          config: validateConfig({ ...config, model: choice.name }),
        },
        signal,
        () => {},
      )
      expect(output.warnings, JSON.stringify(output)).toEqual([])
      expect(output.changes.map((item) => item.op)).toEqual([
        kind === '合并' ? 'merge' : kind === '移动' ? 'move' : 'order',
      ])
      const next = prepare(doc, { sid: s.id, tid: root.id, title: root.title }, mode, output, 'changes', {
        theme: 'aurora',
        structure: 'mind',
      })
      expect(next.doc.sheets).toHaveLength(2)
      expect(next.doc.sheets[0]).toBe(s)
      const ordered = next.doc.sheets[1].rootTopic.children!.attached!
      if (kind === '排序') expect(ordered.map((n) => n.title)).toEqual(['选书', '交流', '整理相片', '归档'])
      else expect(ordered).toHaveLength(3)
      if (kind === '移动') expect(ordered[0].children?.attached?.[0].title).toBe('整理相片')
      for (const legacy of [true, false]) checkedArchive(next.doc, legacy, next.sid)
    },
    245000,
  )
  it('用字幕编号整理视频并生成可跳转的 Xmind 章节', async () => {
    const config = defaultConfig('lmstudio')
    const [model] = await listModels(config, signal)
    const cues = readCues(
      '00:00 城市阳台如何种植薄荷。\n00:10 首先挑选排水良好的陶盆。\n01:08 第二部分如何日常照护。\n01:15 每天检查土壤湿度，不要积水。',
    )
    const answer = await summarizeCaptions(
      cues,
      '标题为阳台薄荷。整理为两个章节，第一章从 [1] 开始讲选盆，第二章从 [3] 开始讲照护。',
      { ...config, model: model.name },
      signal,
      () => {},
    )
    expect(answer).toContain('薄荷')
    expect(answer).toMatch(/\[00:00\]/)
    expect(answer).toMatch(/\[01:08\]/)
    const proposal = parseProposal(answer, 'map', { scope: 'none', refs: [], text: '' }, base)
    const next = prepare(base, dest, 'map', proposal, 'sheet', {
      theme: 'aurora',
      structure: 'right',
      videoURL: 'https://youtu.be/AbCd1234_Xy',
    })
    expect(next.doc.sheets[1].rootTopic.children!.attached![1].href).toMatch(/&t=68s$/)
    for (const legacy of [true, false]) checkedArchive(next.doc, legacy, next.sid)
  }, 245000)
  it('兼容无修改的纯问答', () => {
    expect(
      parseProposal('{"answer":"信息不足","edits":[]}', 'chat', { refs: [], scope: 'none', text: '' }, base).kind,
    ).toBe('text')
  })
})
