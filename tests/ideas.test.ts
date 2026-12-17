import { it, describe, expect } from 'vitest'
import { Editor } from '../src/core/editor'
import { newDoc } from '../src/core/model'
import { children } from '../src/core/tree'
import { collectIdeas, pinIdeas, inbox, gatherIdeas } from '../src/core/ideas'
import { readXmind, writeXmind } from '../src/io/xmind'

describe('头脑风暴', () => {
  it('按行收集，保留作者、位置和样式，整理和撤销保持稳定', () => {
    const e = new Editor(newDoc())
    const cards = collectIdeas(' 1. 走访\n\n- 设计问卷\r\n• 评估反馈\n安排回访', '策划人')
    e.change((s) => pinIdeas(s, cards, 520, 100))
    e.change((s) => pinIdeas(s, collectIdeas('分享结果', '设计师'), 520, 100))
    expect(inbox(e.sheet)).toHaveLength(5)
    for (const classic of [true, false]) {
      const s = readXmind(writeXmind(e.get().doc, { classic }), '讨论.xmind').sheets[0]
      const notes = inbox(s)
      expect(notes.map((t) => t.title)).toEqual(['走访', '设计问卷', '评估反馈', '安排回访', '分享结果'])
      expect(notes[0].zt?.idea?.author).toBe('策划人')
      expect(new Set(notes.map((t) => JSON.stringify(t.position))).size).toBe(5)
      expect(notes[2].style?.properties['svg:fill']).toBe(cards[2].style?.properties['svg:fill'])
    }
    e.change((s) =>
      gatherIdeas(
        s,
        cards.slice(0, 2).map((c) => c.id),
        s.rootTopic.id,
        '调研',
      ),
    )
    expect(inbox(e.sheet)).toHaveLength(3)
    const group = children(e.sheet.rootTopic)[0]
    expect(group.title).toBe('调研')
    expect(children(group).map((n) => n.title)).toEqual(['走访', '设计问卷'])
    expect(children(group)[0].position).toBeUndefined()
    expect(children(group)[0].zt?.idea).toBeUndefined()
    e.history()
    expect(inbox(e.sheet)).toHaveLength(5)
    expect(children(e.sheet.rootTopic)).toHaveLength(0)
  })
  it('限制单次收集数量和长度', () => {
    expect(() => collectIdeas('字'.repeat(801), '')).toThrow('800')
    expect(() => collectIdeas('想法\n'.repeat(121), '')).toThrow('120')
    expect(collectIdeas(' \n ', '')).toEqual([])
  })
})
