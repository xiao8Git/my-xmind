import { describe, it, expect } from 'vitest'
import { newDoc, newTopic, setNote } from '../src/core/model'
import {
  mapVideo,
  captionLines,
  scriptVideo,
  narration,
  videoClock,
  videoCaptions,
  videoPlan,
  videoDefaults,
} from '../src/core/video'
import { readScript, scriptSlides } from '../src/core/manuscript'

describe('导图和 AI 讲稿转演示视频', () => {
  const sheet = newDoc('测试').sheets[0]
  const t = sheet.rootTopic
  t.title = '读书分享'
  t.image = { src: 'xap:resources/illustration.png', width: 180, height: 180 }
  t.children = { attached: Array.from({ length: 6 }, (_, i) => newTopic('讨论 ' + (i + 1))) }
  setNote(t, '仅讲者可见')
  setNote(t.children.attached![1], '会前联系 555-1234')
  const { slides } = mapVideo([sheet], '演示')
  it('只把主题和要点放进画面，保留插画路径并避免隐式配音', () => {
    expect(slides.map((s) => s.points.length)).toEqual([4, 2])
    expect(slides[1].image).toBe(t.image?.src)
    expect(slides[0].points.join('')).not.toContain('555')
    expect(narration(slides[0], 'silent')).toBe('')
    expect(narration(slides[0], 'points')).not.toContain('555')
    expect(narration(slides[0], 'notes')).toContain('555')
    expect(narration(slides[0], 'notes')).toContain('仅讲者可见')
    expect(t.children?.attached?.length).toBe(6)
  })
  it('讲稿与导图共用画面结构，支持范围、空白旁白与单页时长', () => {
    const pages = scriptSlides(
      readScript('# 开场\n## 介绍书目\n- 每人选一本\n> 你想分享什么？\n## 讨论\n- 选出好书'),
    )
    const movie = scriptVideo(pages, '开场')
    const opts = { ...videoDefaults, voice: 'notes' as const }
    const frames = videoPlan(movie.slides, opts, { 1: { text: '', seconds: 7 } }, 0, 1)
    expect(frames.map((f) => f.text)).toEqual(['你想分享什么？', ''])
    expect(frames[1].seconds).toBe(7)
    expect(frames[0].slide.points).toEqual(['每人选一本'])
    expect(videoPlan(movie.slides, opts, { 1: { text: '插入新的旁白' } }, 1, 1)[0].text).toBe('插入新的旁白')
    expect(videoPlan(movie.slides, videoDefaults, { 1: { text: '朗读不应包含此内容' } }, 1, 1)[0].text).toBe('')
    expect(() => videoPlan(movie.slides, opts, {}, 2, 1)).toThrow(/起止页/)
    expect(() => videoPlan(movie.slides, opts, { 1: { text: '字'.repeat(3001) } }, 0, 1)).toThrow(/3000/)
    expect(() => videoPlan(movie.slides, opts, { 1: { seconds: 0 } }, 0, 1)).toThrow(/时长/)
    expect(() => videoPlan(Array(101).fill(slides[0]), opts, {}, 0, 100)).toThrow(/100 页/)
  })
  it('按实际语音结束时间分段生成字幕，静音画面采用标题，行号连贯', () => {
    const frames = videoPlan(
      slides,
      { ...videoDefaults, voice: 'points' },
      { 0: { text: '第一行\n第二行' }, 1: { text: '' } },
      0,
      1,
    )
    const lines = videoCaptions(frames, [
      { start: 0, speechEnd: 4350, end: 5000 },
      { start: 5000, end: 10200, speechEnd: 5000 },
    ])
    expect(lines).toContain('00:00:00,350 --> 00:00:02,350\r\n第一行')
    expect(lines).toContain('00:00:02,350 --> 00:00:04,350\r\n第二行')
    expect(lines).toContain('3\r\n00:00:05,000 --> 00:00:10,200\r\n读书分享')
    expect(lines).not.toContain('555')
    expect(videoClock(123.4)).toBe('02:03')
    const sample = '字'.repeat(29) + '。请大家分享感受！'
    expect(captionLines(sample)).toEqual(['字'.repeat(29) + '。', '请大家分享感受！'])
  })
})
