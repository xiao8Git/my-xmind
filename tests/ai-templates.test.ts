import { describe, it, expect } from 'vitest'
import { newDoc, newSheet, noteOf } from '../src/core/model'
import { templates } from '../src/core/templates'
import { inbox, gatherIdeas } from '../src/core/ideas'
import { children } from '../src/core/tree'
import {
  collectContext,
  composePrompt,
  thinkingStyles,
  validateJob,
  type AgentOptions,
  type ThinkingStyle,
} from '../src/core/agent'
import { fitTemplate, parseProposal, prepare } from '../src/io/proposals'
import { readXmind } from '../src/io/xmind'
import { checkedArchive } from '../src/io/compatibility'
import { Editor } from '../src/core/editor'
import { layout } from '../src/view/layout'

const doc = newDoc('项目', newSheet('活动', '露天电影'))
const sheet = doc.sheets[0]
const dest = { sid: sheet.id, tid: sheet.rootTopic.id, title: sheet.rootTopic.title }
const context = collectContext(doc, sheet.id, [], 'branch', false)
const options: AgentOptions = {
  mode: 'map',
  instruction: '社区露天电影',
  material: '',
  language: '',
  tone: '',
  depth: 'normal',
}
const present = { theme: 'aurora', structure: 'mind' as const }
describe('模板与头脑风暴', () => {
  it('每个 AI 模板使用指定分支、图标和结构，且预览不动原稿', () => {
    for (const [i, t] of templates.entries()) {
      if (!i) continue
      const prompt = composePrompt({ ...options, template: i }, context)
      const branches = t.branches.map(([key]) => key)
      for (const name of branches) expect(prompt.system).toContain(name)
      const response = ['# 露天电影', ...branches.map((name) => '- ' + name + '\n  - 待确认')].join('\n')
      const next = prepare(doc, dest, 'map', parseProposal(response, 'map', context, doc), 'sheet', {
        template: i,
        theme: t.theme,
        structure: t.structure,
      })
      expect(next.doc.sheets[0]).toBe(sheet)
      const newSheet = next.doc.sheets[1]
      expect(newSheet.zt?.theme).toBe(t.theme)
      expect(children(newSheet.rootTopic).map((v) => v.zt?.icon)).toEqual(t.branches.map((b) => b[1]))
      expect(layout(newSheet).nodes.length).toBe(branches.length * 2 + 1)
      for (const old of [true, false]) checkedArchive(next.doc, old, next.sid)
    }
    expect(doc.sheets).toHaveLength(1)
  })
  it('修正模型返回的额外分支和缺项，保留备注、嵌套建议和手动删选', () => {
    const text =
      '# 晚会\n> 原有描述\n- W（劣势）\n  - 成本\n- 优势：参加者多\n- Strengths\n  - 交通方便\n- 机会 (O)\n  - 合作\n- 后续\n  - 复盘\n    - 问卷\n    > 每周'
    const proposal = fitTemplate(parseProposal(text, 'map', context, doc), 8)
    expect(proposal.warnings.join(' ')).toContain('威胁 T')
    const build = (omit: number[]) =>
      prepare(doc, dest, 'map', proposal, 'sheet', { ...present, template: 8, omit }).doc.sheets[1].rootTopic
    const root = build([])
    expect(children(root).map((n) => n.title)).toEqual(['优势 S', '劣势 W', '机会 O', '威胁 T'])
    expect(children(children(root)[0]).map((n) => n.title)).toEqual(['参加者多', '交通方便'])
    expect(children(children(root)[3])[0].title).toEqual('待确认')
    for (const t of ['原有描述', '后续', '复盘', '问卷', '每周']) expect(noteOf(root)).toContain(t)
    expect(children(build([2]))).toHaveLength(3)
  })
  it('六种不同思考方式提供独立的发散引导，离线规则不冒充模型', () => {
    for (const style of Object.keys(thinkingStyles) as ThinkingStyle[]) {
      const params = { ...options, mode: 'ideas' as const, style, cards: true }
      const prompt = composePrompt(params, context)
      expect(prompt.system).toContain(thinkingStyles[style][1])
      expect(prompt.system).toContain('便签')
      if (style !== 'open') expect(() => validateJob(params, context, 'local')).toThrow('模型')
    }
  })
  it.each([false, true])('可按建议勾选生成便签，保存重开后保留细节并可继续整理，旧格式 %s', (classic) => {
    const response = '- 申请场地\n  - 确定放映地点\n  - 预留雨天备选\n- 选择影片\n- 组织报名'
    const draft = prepare(doc, dest, 'ideas', parseProposal(response, 'ideas', context, doc), 'cards', {
      ...present,
      omit: [1],
    })
    const check = checkedArchive(draft.doc, classic, sheet.id)
    const edit = new Editor(readXmind(check.bytes, '便签.xmind'))
    const cards = inbox(edit.sheet)
    expect(cards).toHaveLength(2)
    expect(cards.map((n) => n.title)).toEqual(['申请场地', '组织报名'])
    expect(noteOf(cards[0])).toContain('预留雨天备选')
    expect(cards[0].position).not.toEqual(cards[1].position)
    expect(cards[0].zt?.idea?.author).toBe('AI')
    edit.change((s) => gatherIdeas(s, draft.ids, dest.tid, '方案'))
    expect(inbox(edit.sheet)).toHaveLength(0)
    expect(children(children(edit.sheet.rootTopic)[0])).toHaveLength(2)
    checkedArchive(edit.get().doc, classic, sheet.id)
    edit.history()
    expect(inbox(edit.sheet)).toHaveLength(2)
  })
})
