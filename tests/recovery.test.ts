import { it, describe, expect } from 'vitest'
import { newDoc, newTopic, newSheet } from '../src/core/model'
import { Editor } from '../src/core/editor'
import { MAX_DEPTH } from '../src/core/limits'
import { insert } from '../src/core/tree'
import { pack, utf8 } from '../src/io/archive'
import { readXmind, writeXmind } from '../src/io/xmind'
import { taskFromContent } from '../src/core/extensions'
import { layout } from '../src/view/layout'

describe('可恢复的文档编辑', () => {
  for (const drop of [false, true])
    it((drop ? '删除主题' : '取消任务') + '后移除悬空依赖，撤销时恢复', () => {
      const doc = newDoc()
      const a = newTopic('启动', { zt: { task: { progress: 20 } } })
      const b = newTopic('审阅', { zt: { task: { progress: 0, dependsOn: [a.id] } } })
      const c = newTopic('提交', { zt: { task: { dependsOn: [a.id, b.id] } } })
      insert(doc.sheets[0].rootTopic, [a, b, c])
      const e = new Editor(doc)
      e.select([a.id])
      if (drop) e.delete()
      else e.setTask(null)
      const deps = (id: string) => e.index.get(id)?.node.zt?.task?.dependsOn
      expect(deps(b.id)).toBeUndefined()
      expect(deps(c.id)).toEqual([b.id])
      e.history()
      expect(deps(b.id)).toEqual([a.id])
      expect(deps(c.id)).toEqual([a.id, b.id])
      e.history(true)
      expect(deps(c.id)).toEqual([b.id])
    })
  it('粘贴层级过深时保留原导图，也不生成无效的历史版本', () => {
    const e = new Editor(newDoc())
    const before = e.get().doc
    const child = newTopic('一级')
    let dest = child
    for (let i = 0; i < MAX_DEPTH; i++) {
      const node = newTopic(String(i))
      insert(dest, [node])
      dest = node
    }
    e.paste({ nodes: [child], links: [] })
    expect(e.get().doc).toBe(before)
    expect(e.get().history).toBe(0)
    expect(e.get().toast?.text).toContain('256')
    expect(() => readXmind(writeXmind(e.get().doc), '原文件.xmind')).not.toThrow()
  })
  it('复制画布超过限制时阻止写入', () => {
    const e = new Editor(newDoc())
    const created = e.change((_, doc) => {
      doc.sheets.push(...Array.from({ length: 512 }, () => newSheet()))
    })
    expect(created).toBe(false)
    expect(e.get().doc.sheets).toHaveLength(1)
  })
  it('损坏的可选数据不会导致画布、排期或旧版导出失败', () => {
    const root = {
      id: 'topic',
      title: '首映式',
      customWidth: { size: 800 },
      children: { attached: [{ id: 'end', title: '第二步' }] },
    }
    const s = {
      id: 'sheet',
      rootTopic: root,
      relationships: [
        { id: 'r', end1Id: 'topic', end2Id: 'end', controlPoints: { 0: null, 1: { x: 20, y: 15 } } },
      ],
    }
    const extra = {
      version: 1,
      sheets: { sheet: { line: {}, compact: 'no', font: 2, branchColors: ['#FFF', null, '?'], rainbow: true } },
      topics: { topic: { task: { owner: '小张', progress: 150, due: '2026-02-30', start: [0] } } },
    }
    const doc = readXmind(
      pack({ 'content.json': utf8(JSON.stringify([s])), 'zhitu.json': utf8(JSON.stringify(extra)) }),
      '修复示例.xmind',
    )
    const sheet = doc.sheets[0]
    expect(sheet.zt).toEqual({ rainbow: true, branchColors: ['#FFF'] })
    expect(sheet.rootTopic.zt?.task).toEqual({ owner: '小张', progress: 100 })
    expect(sheet.rootTopic.customWidth).toBeUndefined()
    expect(layout(sheet).relations[0].path).not.toContain('NaN')
    expect(() => writeXmind(doc, { classic: true })).not.toThrow()
  })
  it('识别以秒和毫秒记录的任务日期', () => {
    const stamp = new Date(2026, 11, 12, 10).getTime()
    expect(taskFromContent({ start: stamp / 1000, due: String(stamp) })).toMatchObject({
      start: '2026-12-12',
      due: '2026-12-12',
    })
  })
  it('相同数据切换到独立草稿时仍触发自动保存', () => {
    const e = new Editor(newDoc())
    let seen = ''
    e.watch(() => {
      seen = e.get().key
    })
    e.open(e.get().doc, 'copy')
    expect(seen).toBe('copy')
  })
})
