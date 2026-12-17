import { describe, expect, it, vi } from 'vitest'
import JSZip from 'jszip'
import { Editor } from '../src/core/editor'
import { newTopic, newDoc, setNote, taskProgress } from '../src/core/model'
import { fromTemplate } from '../src/core/templates'
import { day, iso, span, taskRows, dragDates } from '../src/core/tasks'
import { slidesFor } from '../src/core/pitch'
import { powerpoint } from '../src/io/pptx'
import { enrichTask, offline, prompts } from '../src/core/assistant'
import { assist, endpointFor, replyText, setSettings, initialModel } from '../src/io/ai'
import { children, visit } from '../src/core/tree'
import { fromLines } from '../src/io/text'

describe('编辑与任务', () => {
  it('新建、输入中文、撤销和恢复各一次', () => {
    const e = new Editor(newDoc())
    const time = vi.spyOn(Date, 'now')
    time.mockReturnValueOnce(5)
    e.add('child')
    time.mockReturnValueOnce(20000)
    e.endEdit('影音资料')
    expect(e.get().history).toBe(1)
    expect(e.node.title).toBe('影音资料')
    e.history()
    expect(e.index.size).toBe(1)
    e.history(true)
    expect(e.node.title).toBe('影音资料')
    e.setTask({ owner: '阿鸣', start: '2026-11-30', due: '2026-12-02', progress: 63 })
    const row = taskRows(e.sheet, false)[0]
    expect(row.progress).toBe(63)
    const { start, end } = span(row)!
    expect(end - start).toBe(2)
    expect(iso(dragDates(start, end, 'move', 1).a)).toBe('2026-12-01')
    expect(dragDates(start, end, 'start', 8).a).toBe(end)
    expect(dragDates(start, end, 'end', -8).b).toBe(start)
    expect(dragDates(start, start, 'new', -8)).toEqual({ a: start - 8, b: start })
    e.marker('task-half')
    expect(taskProgress(e.node)).toBe(50)
  })
  it('只读会话不能写入、删除或更改历史', () => {
    const e = new Editor()
    const doc = e.get().doc
    e.patch({ readonly: true })
    e.add()
    e.setTask({ progress: 22 })
    e.delete()
    e.history()
    expect(e.get().doc).toBe(doc)
    expect(e.get().history).toBe(0)
  })
})
describe('演示与 PowerPoint', () => {
  it('按六项一页分页，保留完整标题和备注', async () => {
    const root = newTopic('标题的完整内容'.repeat(24), {
      children: { attached: Array.from({ length: 14 }, (_, i) => newTopic('序号' + i)) },
    })
    setNote(root, '讲者提醒：核对数据 & 现场讨论')
    setNote(children(root)[12], '这一项有额外备注')
    const doc = newDoc()
    doc.sheets[0].rootTopic = root
    expect(slidesFor(doc.sheets[0]).map((s) => s.bullets.length)).toEqual([6, 6, 2])
    const bytes = await powerpoint(doc.sheets, doc.assets, doc.name)
    const zip = await JSZip.loadAsync(bytes)
    const notes = await zip.file('ppt/notesSlides/notesSlide3.xml')!.async('text')
    expect(notes).toContain('这一项有额外备注')
    expect(notes).toContain('讲者提醒')
    expect(notes).toContain(root.title)
    expect(await zip.file('ppt/slides/slide3.xml')!.async('text')).toContain('序号13')
    for (const path of Object.keys(zip.files).filter((k) => k.endsWith('.xml'))) {
      const parsed = new DOMParser().parseFromString(await zip.file(path)!.async('text'), 'text/xml')
      expect(parsed.querySelector('parsererror'), path).toBeNull()
    }
  })
  it('示例包含 7 页和 7 个已排期的任务', () => {
    const sheet = fromTemplate(1).sheets[0]
    expect(slidesFor(sheet)).toHaveLength(7)
    expect(taskRows(sheet, false).filter((t) => span(t))).toHaveLength(7)
  })
})
describe('材料整理', () => {
  it('提取待办，过滤已完成内容并解析相对日期', () => {
    const content = '会议纪要\n@小林 12月23日提交封面初稿。\n@阿哲 明天完成现场彩排。\n已完成测试。'
    const text = offline('tasks', newTopic('会议'), content)
    const { root, list } = fromLines(text)
    visit(root, ({ node }) => enrichTask(node, day('2026-12-18')!))
    expect(list.map((t) => t.zt?.task)).toEqual([
      { owner: '小林', due: '2026-12-23', progress: 0 },
      { owner: '阿哲', due: '2026-12-19', progress: 0 },
    ])
    const badDate = newTopic('截止 2026-02-31')
    enrichTask(badDate)
    expect(badDate.zt?.task?.due).toBeUndefined()
  })
  it('本地整理、检索和摘要不调用网络，且不会把附件或无关分支放入提示词', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
    const t = newTopic('会议内容', { href: 'https://example.org/private' })
    setNote(t, '视觉设计需要根据用户反馈更新。开发分支完成验收。')
    const text = await assist('ask', t, '视觉设计', new AbortController().signal, initialModel)
    expect(text).toContain('用户反馈')
    expect(offline('summary', t, '')).toContain('视觉设计')
    expect(offline('ideas', t, '')).toContain('讨论要点')
    expect(offline('ideas', t, '项目策划')).toContain('目标与用户')
    expect(offline('map', t, '活动计划\n物料：折页、立牌。餐饮：饮品、水果。')).toContain('  - 立牌')
    expect(prompts('summary', t, '').user).not.toContain('private')
    expect(prompts('map', t, '自带材料').user).not.toContain('视觉设计')
    expect(spy).not.toHaveBeenCalled()
  })
  it('按协议调用可选模型，拒绝非本机明文服务且不持久化密钥', async () => {
    expect(endpointFor('ollama', 'http://127.0.0.1:11434')).toBe('http://127.0.0.1:11434/api/chat')
    expect(() => endpointFor('compatible', 'http://example.org')).toThrow('HTTPS')
    expect(replyText('ollama', { message: { content: '理解' } })).toBe('理解')
    const mock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify({ choices: [{ message: { content: '- 云端回答' } }] }), { status: 200 }),
      )
    setSettings({
      engine: 'compatible',
      key: 'test-ephemeral-only',
      model: 'test',
      endpoint: 'https://example.org/v1',
    })
    const result = await assist('ideas', newTopic('测试'), '', new AbortController().signal)
    expect(result).toBe('- 云端回答')
    expect(mock).toHaveBeenCalledWith(
      'https://example.org/v1/chat/completions',
      expect.objectContaining({ method: 'POST', redirect: 'error' }),
    )
    expect(localStorage.getItem('zhitu-model-settings')).not.toContain('test-ephemeral-only')
    setSettings(initialModel)
  })
})
