import { describe, it, expect, vi } from 'vitest'
import { newDoc, noteOf } from '../src/core/model'
import { children } from '../src/core/tree'
import {
  cueClock,
  cueOutline,
  isVideoLink,
  readCues,
  videoAddress,
  transcript,
  videoMarkdown,
} from '../src/core/captions'
import {
  analyzeVideo,
  captionRequests,
  defaultVideoModel,
  readInteraction,
  summarizeCaptions,
  videoRequest,
  videoSections,
} from '../src/io/youtube'
import { defaultConfig, videoEndpoint, transport } from '../src/io/ai'
import { checkedArchive } from '../src/io/compatibility'
import { parseProposal, prepare, standalonePreview } from '../src/io/proposals'
import { readXmind } from '../src/io/xmind'

const canonical = 'https://www.youtube.com/watch?v=AbCd1234_Xy'
const address = 'https://youtu.be/AbCd1234_Xy?si=private-code&t=30#discard'
const signal = () => new AbortController().signal
const service = { instruction: '整理讲解的案例', model: defaultVideoModel, key: 'example-only-key', address }
const answer = {
  title: '阳台种植',
  sections: [
    { seconds: 0, title: '选盆', points: ['陶盆', '检查漏水孔'] },
    { seconds: 304, title: '护理', points: ['日照和水量'] },
  ],
}
const response = JSON.stringify({
  status: 'completed',
  steps: [
    { type: 'thought', content: [{ type: 'text', text: 'hidden' }] },
    { type: 'model_output', content: [{ type: 'text', text: JSON.stringify(answer) }] },
  ],
})
describe('YouTube 与字幕成图', () => {
  it('从不同分享地址提取单个视频编号，删除列表、短链跟踪信息和时间偏移', () => {
    for (const v of [
      address,
      canonical + '&t=20s&list=private',
      'https://www.youtube.com/shorts/AbCd1234_Xy/',
      'https://m.youtube.com/live/AbCd1234_Xy',
      'https://www.youtube-nocookie.com/embed/AbCd1234_Xy',
    ]) {
      expect(isVideoLink(v)).toBe(true)
      expect(videoAddress(v)).toBe(canonical)
    }
    for (const v of [
      '',
      'http://youtu.be/AbCd1234_Xy',
      'https://evil.local/?url=' + canonical,
      'https://www.youtube.com.evil.example/watch?v=AbCd1234_Xy',
      'javascript:alert(1)',
      'https://www.youtube.com/watch?v=123',
      'https://x:y@youtu.be/AbCd1234_Xy',
      canonical + '&v=aabbccddeef',
      'https://youtu.be:444/AbCd1234_Xy',
      'https://youtu.be/AbCd1234_Xy/other',
      'https://youtube.com/playlist?list=abc',
    ]) {
      expect(() => videoAddress(v)).toThrow('单个')
    }
  })
  it('兼容 WebVTT、带序号的 SRT、粘贴时间点和本机录音的字幕行，处理重复的滚动字幕', () => {
    const text =
      'WEBVTT\n\nNOTE 片头\n作者\n\ncue-1\n00:00.100 --> 00:01.500 align:center\n<c>选陶盆</c>\n\n00:01.590 --> 00:03.230\n选陶盆\n检查漏水孔\n\n00:59:59.900 --> 01:00:00.200\n预留空间\n\n01:00:04.330 --> 01:00:07.610\n水量 &amp; 日照'
    const cues = readCues(text)
    expect(cues.map((c) => c.text)).toEqual(['选陶盆', '检查漏水孔', '预留空间', '水量 & 日照'])
    expect(transcript(cues)).toContain('01:00:04 水量 & 日照')
    expect(readCues(transcript(cues))).toEqual(cues)
    expect(
      readCues('1\r\n00:00:03,400 --> 00:00:04,600\r\n开头\r\n\r\n2\r\n00:42:04,009 --> 00:42:05,220\r\n结尾'),
    ).toEqual([
      { seconds: 3, text: '开头' },
      { seconds: 2524, text: '结尾' },
    ])
    expect(readCues('[00:15.02 → 00:21.26] 录音\n【画面 00:19】\n无关 OCR\n[01:03.03 → 01:03.89] 回顾')).toEqual([
      { seconds: 15, text: '录音' },
      { seconds: 63, text: '回顾' },
    ])
    expect(readCues('0:00 开头\n[1:21] 重点\n12:01:02 结尾').map((c) => c.seconds)).toEqual([0, 81, 43262])
    expect(readCues('00:01 好\n00:02 好')).toHaveLength(2)
    expect(
      readCues('1\n00:00:00,000 --> 00:00:01,000\n你好\n\n2\n00:00:01,000 --> 00:00:02,000\n你好\n再见').map(
        (c) => c.text,
      ),
    ).toEqual(['你好', '你好 再见'])
    for (const bad of [
      '00:01.100 --> 00:02.100\n开场\n00:03 --> 时间待定\n介绍',
      'WEBVTT\n',
      '0:01 A\n0:00 B',
      '00:03.000 --> 00:02.900\nB',
      '[00:81] 错误',
      '[99:61:02] 错误',
      '一行没有时间点的文本',
    ])
      expect(() => readCues(bad)).toThrow()
    expect(() => cueClock(-1)).toThrow()
  })
  it.each([true, false])('按时段生成、手动勾选、另存、重读，中心和章节只指向用户视频 · 旧版 %s', (legacy) => {
    const doc = newDoc('其他画布'),
      root = doc.sheets[0].rootTopic
    const dest = { sid: doc.sheets[0].id, tid: root.id, title: root.title }
    const cues = readCues(
      '00:00 开场\n00:12 案例一\n01:12 第二章\n01:16 [案例二](https://evil.invalid)\n01:30:12 练习',
    )
    const md = videoMarkdown(cueOutline(cues, '案例课', 60))
    const proposal = parseProposal(md, 'map', { scope: 'none', refs: [], text: '' }, doc)
    const options = { structure: 'right' as const, theme: 'ink', omit: [0] }
    const next = prepare(doc, dest, 'map', proposal, 'sheet', {
      ...options,
      videoURL: address,
      keepMaterial: transcript(cues),
    })
    expect(next.doc.sheets[0]).toBe(doc.sheets[0])
    const standalone = standalonePreview(next)
    const bytes = checkedArchive(standalone, legacy, next.sid).bytes
    const file = readXmind(bytes, '视频导图.xmind')
    const node = file.sheets[0].rootTopic
    expect(node.href).toBe(canonical)
    expect(noteOf(node)).toBe(transcript(cues))
    expect(children(node).map((c) => c.href)).toEqual([canonical + '&t=72s', canonical + '&t=5412s'])
    expect(children(children(node)[0])[0].href).toBeUndefined()
    expect(children(children(node)[0])[0].title).toBe('案例二')
    const noUrls = prepare(doc, dest, 'map', proposal, 'children', options)
    expect(children(noUrls.doc.sheets[0].rootTopic)[0].href).toBeUndefined()
    expect(() =>
      prepare(doc, dest, 'map', proposal, 'sheet', { ...options, videoURL: 'file:///tmp/err' }),
    ).toThrow()
  })
  it('视频服务只接收清理后的链接和指令，密钥仅用于独立请求头，并限制目标与重定向', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(response))
    const answerText = await analyzeVideo(service, signal())
    expect(answerText).toContain('[05:04] 护理')
    expect(spy).toHaveBeenCalledTimes(1)
    const [url, opts] = spy.mock.calls[0]
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions')
    expect(opts).toMatchObject({
      method: 'POST',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      headers: { 'x-goog-api-key': service.key, 'Api-Revision': '2026-05-20' },
    })
    expect(opts?.headers).not.toHaveProperty('Authorization')
    const payload = JSON.parse(opts?.body as string)
    expect(payload.store).toBe(false)
    expect(payload.input[1]).toEqual({ type: 'video', uri: canonical })
    expect(payload.input[0].text).toContain(service.instruction)
    expect(payload.response_format.mime_type).toBe('application/json')
    expect(opts?.body).not.toContain(service.key)
    expect(opts?.body).not.toContain('private-code')
    expect(localStorage.getItem('zhitu-model-settings') ?? '').not.toContain(service.key)
    await expect(
      transport({ key: service.key }, 'youtubeVideo', { url: videoEndpoint + '/other', body: '{}' }, signal()),
    ).rejects.toThrow()
    for (const patch of [
      { key: '' },
      { key: 'a\nb' },
      { model: 'http://evil.invalid' },
      { instruction: '内容'.repeat(1000) },
    ])
      expect(() => videoRequest({ ...service, ...patch })).toThrow()
    const ac = new AbortController()
    ac.abort()
    await expect(analyzeVideo(service, ac.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(spy).toHaveBeenCalledTimes(1)
  })
  it('拒绝半成品、错误顺序、过长或缺失的章节，不使用模型提供的外链', () => {
    expect(readInteraction(response)).toEqual(answer)
    expect(() => readInteraction(response.replace('completed', 'failed'))).toThrow()
    expect(() =>
      readInteraction(
        '{"status":"completed","steps":[{"type":"thought","content":[{"type":"text","text":"private"}]}]}',
      ),
    ).toThrow()
    const bad = [
      {},
      { seconds: 1, title: 'x', points: 12 },
      { seconds: -1 },
      { seconds: '10' },
      { seconds: 0.56 },
      { seconds: 360000 },
    ]
    for (const patch of bad)
      expect(() =>
        videoSections(
          JSON.stringify({ title: 'x', sections: [answer.sections[1], { ...answer.sections[0], ...patch }] }),
        ),
      ).toThrow()
    expect(() =>
      videoSections('{"title":"课","sections":[{"n":3,"title":"不存在","points":[]}]}', readCues('0:00 首句')),
    ).toThrow('不存在')
    const text = videoMarkdown({
      title: '课\n- 私货',
      sections: [
        { seconds: 2, title: '看[案例](https://example.invalid)', points: ['\n- [坏链接](file:///oops)'] },
      ],
    })
    expect(text).not.toContain('file:')
    expect(text).not.toContain('https:')
    expect(text.split('\n')).toHaveLength(3)
  })
  it('字幕按容量分段，本机模型只能引用原字幕编号，时间直接取原时间点', async () => {
    const raw = JSON.stringify({
      title: '课堂',
      sections: [
        { title: '第一课', n: 1, points: ['一'] },
        { title: '实践', n: '[3]', points: [] },
      ],
    })
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: raw } }] })))
    const cues = readCues('00:00 准备\n0:24 材料\n01:05 实验')
    const model = { ...defaultConfig('lmstudio'), model: 'local' }
    const md = await summarizeCaptions(cues, '请保留重点', model, signal(), () => {})
    expect(md).toContain('[01:05] 实践')
    expect(spy.mock.calls[0][0]).toBe('http://127.0.0.1:1234/v1/chat/completions')
    const body = spy.mock.calls[0][1]?.body as string
    expect(body).toContain('[3]')
    expect(body).toContain('请保留重点')
    expect(body).not.toContain('youtube')
    const long = Array.from({ length: 150 }, (_, i) => ({ seconds: i, text: '示例'.repeat(55) }))
    expect(captionRequests(long, 'ollama', '')).toHaveLength(2)
    expect(captionRequests(long, 'lmstudio', '')).toHaveLength(1)
    expect(cueOutline(long, '案例', 60).sections[0].points).toHaveLength(7)
  })
})
