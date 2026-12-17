import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { newSheet, newDoc, newTopic, setNote } from '../src/core/model'
import { insert } from '../src/core/tree'
import { wordDocument } from '../src/io/docx'
import { excelWorkbook } from '../src/io/xlsx'
import { powerpoint } from '../src/io/pptx'
import { articleAddress, articleText, readArticle } from '../src/io/article'
import {
  readMaterial,
  recognize,
  combineMaterials,
  transcribe,
  hasSubtitles,
  subtitleFile,
  movieText,
} from '../src/io/material'
import { visionImage, imageMessage } from '../src/io/vision'
import { INPUT_LIMIT, runJob, planRequests, type AgentJob } from '../src/io/agent'
import { initialModel, defaultConfig } from '../src/io/ai'
import { prepare } from '../src/io/proposals'
import { checkedArchive } from '../src/io/compatibility'
import { readXmind } from '../src/io/xmind'
import { utf8 } from '../src/io/archive'
import { collectContext } from '../src/core/agent'
const signal = () => new AbortController().signal
function file(name: string, source: string | Uint8Array, type = '') {
  const data = typeof source === 'string' ? utf8(source) : source
  const buffer = new Uint8Array(data).buffer
  const result = new File([buffer], name, { type })
  Object.defineProperty(result, 'arrayBuffer', { value: async () => buffer })
  return result
}
describe('参考材料由本机处理', () => {
  it('把有时间的语音按原顺序导出为 SRT，排除画面 OCR 和其他材料', async () => {
    const lines =
      '课堂\n[00:00.00 → 00:02.08] 开场说明\n【画面 00:01.05】\n课程 528\n[00:16.10 → 01:05.21] 练习 & 讨论'
    expect(hasSubtitles(lines)).toBe(true)
    expect(hasSubtitles('讲解 [1]【画面 00:00.01】')).toBe(false)
    const srt = subtitleFile(lines)
    expect(srt).toBe(
      '1\r\n00:00:00,000 --> 00:00:02,080\r\n开场说明\r\n\r\n2\r\n00:00:16,100 --> 00:01:05,210\r\n练习 & 讨论\r\n',
    )
    const result = await readMaterial(file('meeting.srt', srt), signal())
    expect(result.text.replaceAll('\r', '')).toBe('开场说明\n练习 & 讨论')
    for (const bad of [
      '[66:00.00 → 70:59.12] test',
      '[00:08.00 → 00:00.00] 颠倒',
      lines + '\n[00:01.00 → 00:02.00] 新的开头',
      '没有字幕',
    ]) {
      expect(() => subtitleFile(bad)).toThrow('字幕')
    }
    await expect(movieText({ language: 'zh', voice: true, interval: 10 }, signal())).rejects.toThrow('桌面版')
  })
  it('提取文章层次、表格和段落，剔除脚本、导航与隐藏内容', () => {
    const input =
      '<html><head><title>阅读</title><script>window.x=true</script></head><body><aside>广告</aside><main>无关项目<article><h1>主题 &amp; 笔记</h1><div>保留内容<br>第二行</div><form>帐号</form><p hidden>不可见</p><ul><li>香蕉</li><li>草莓</li></ul><h2>小结</h2><table><tr><td>星期五</td><td>19点</td></tr></table></article></main></body></html>'
    const result = articleText(input)
    expect(result).toContain('# 主题 & 笔记\n保留内容\n第二行\n- 香蕉\n- 草莓\n## 小结')
    expect(result).toContain('星期五')
    expect(result).not.toMatch(/脚本|window|广告|无关|不可见|帐号/)
    expect(() => articleText('<script>1234567890123</script>')).toThrow('没有提取到')
  })
  it('网址限制为无凭据的 HTTPS，去掉片段，网页请求无 Cookie 和引用页', async () => {
    for (const url of [
      'http://example.org',
      'https://user:password@site.org',
      'https://localhost',
      'https://127.0.0.1',
      'https://[::1]',
      'file:///book',
      'https://room.local',
      'https://site.org:9443/',
      'data:text/html,foo',
    ])
      expect(() => articleAddress(url)).toThrow('HTTPS')
    const url = 'https://example.org/index?p=1#step'
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('<title>摘要</title><main><p>可见的活动主题及时间安排</p></main>', {
        headers: { 'content-type': 'text/html; charset=UTF-8' },
      }),
    )
    const value = await readArticle(url, signal())
    expect(value).toEqual({ text: '# 摘要\n可见的活动主题及时间安排', partial: false })
    expect(spy).toHaveBeenCalledWith(
      'https://example.org/index?p=1',
      expect.objectContaining({
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      }),
    )
  })
  it('不能误读二进制网页、过大网页或已取消请求', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('abc', { headers: { 'Content-Type': 'image/png' } }))
      .mockResolvedValueOnce(new Response('abc', { headers: { 'Content-Length': '4194305' } }))
    const url = 'https://example.org/'
    await expect(readArticle(url, signal())).rejects.toThrow('文字网页')
    await expect(readArticle(url, signal())).rejects.toThrow('4 MB')
    const stopped = new AbortController()
    stopped.abort()
    await expect(readArticle(url, stopped.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(spy).toHaveBeenCalledTimes(2)
  })
  it('导图和三种 Office 文件作为材料时不传原始包或名称', async () => {
    const doc = newDoc('内部编号', newSheet('课程', '植物笔记'))
    const lesson = newTopic('第一讲 播种')
    setNote(lesson, '需要种子与花盆')
    insert(doc.sheets[0].rootTopic, [lesson])
    const spy = vi.spyOn(globalThis, 'fetch')
    const formats = {
      xmind: checkedArchive(doc, false, doc.sheets[0].id).bytes,
      docx: wordDocument(doc.sheets),
      xlsx: excelWorkbook(doc.sheets),
      pptx: await powerpoint(doc.sheets, doc.assets, '植物笔记'),
    }
    for (const [ext, bytes] of Object.entries(formats)) {
      const value = await readMaterial(file('内部编号.' + ext, bytes), signal())
      expect(value.text, ext).toContain('播种')
      expect(value.text, ext).not.toMatch(/内部编号|content\.json|word\/document\.xml/)
    }
    expect(spy).not.toHaveBeenCalled()
  })
  it('正确截取长文本和表情，字幕去掉序号与时间轴，浏览器不会远程转写', async () => {
    const max = combineMaterials([{ text: '甲'.repeat(INPUT_LIMIT - 1) + '😀后段', partial: false }])
    expect(max.partial).toBe(true)
    expect(max.text.length).toBe(INPUT_LIMIT - 1)
    const subtitles = await readMaterial(
      file(
        'test.srt',
        '1\n00:00:05,145 --> 00:00:08,341\n第一段内容\n\n2\n00:00:15,630 --> 00:00:18,000\n第二段内容',
      ),
      signal(),
    )
    expect(subtitles.text).toBe('第一段内容\n第二段内容')
    const spy = vi.spyOn(globalThis, 'fetch')
    await expect(transcribe(file('秘密.mp3', '123'), 'auto', signal())).rejects.toThrow('桌面版')
    await expect(recognize(undefined, signal())).rejects.toThrow('桌面版')
    expect(spy).not.toHaveBeenCalled()
  })
})
describe('附图分析与写入', () => {
  const url = 'data:image/jpeg;base64,/9j/2Q=='
  const picture = { id: '仅供界面使用', url, width: 800, height: 400 }
  const model = { ...defaultConfig('lmstudio'), model: 'vision' }
  function vision(): AgentJob {
    const doc = newDoc('测试', newSheet('私有图', '不应自动发送'))
    doc.assets['resources/private.png'] = new Uint8Array(readFileSync('tests/fixtures/symbol.png'))
    const sheet = doc.sheets[0]
    return {
      base: doc,
      context: collectContext(doc, sheet.id, [], 'none', false),
      config: model,
      node: sheet.rootTopic,
      previous: [],
      pictures: [picture],
      options: { mode: 'map', language: '英语', material: '', instruction: '', tone: '简洁', depth: 'normal' },
    }
  }
  it('两类读图报文只接受显式选中的 JPEG 数据，不引用网络图片与本机路径', async () => {
    expect(imageMessage('ollama', '说明', [url])).toEqual({ role: 'user', content: '说明', images: ['/9j/2Q=='] })
    expect(imageMessage('compatible', '说明', [url])).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: '说明' },
        { type: 'image_url', image_url: { url } },
      ],
    })
    for (const urls of [
      ['https://example.org/picture.jpg'],
      ['file:///tmp/img.jpg'],
      ['data:image/png;base64,AAAA'],
      Array(5).fill(url),
    ])
      expect(() => imageMessage('compatible', '', urls)).toThrow()
    await expect(visionImage(utf8('文件'), signal())).rejects.toThrow('读图支持')
    const ac = new AbortController()
    ac.abort()
    await expect(visionImage(utf8('图片'), ac.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })
  it('仅传选中的图，不自动打包书签、其他材料或整张画布。按需保留图片到新画布并重开', async () => {
    const job = vision()
    expect(() => planRequests({ ...job, config: initialModel })).toThrow('视觉')
    expect(() => planRequests({ ...job, config: defaultConfig('apple') })).toThrow('视觉')
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ choices: [{ message: { content: '# 栽培计划\n- 播种\n- 浇水' } }] })),
      )
    const parsed = await runJob(job, signal(), () => {})
    const body = String(spy.mock.calls[0][1]?.body)
    expect(body).toContain(url)
    expect(body).not.toMatch(/私有图|不应自动发送|仅供界面使用|private.png/)
    const dest = { sid: job.base.sheets[0].id, tid: job.node.id, title: job.node.title }
    const options = { structure: 'mind' as const, theme: 'aurora' }
    const plain = prepare(job.base, dest, 'map', parsed, 'sheet', options)
    expect(plain.doc.sheets[1].rootTopic.image).toBeUndefined()
    const part = prepare(job.base, dest, 'map', parsed, 'sheet', { ...options, cover: picture })
    for (const classic of [false, true]) {
      const bytes = checkedArchive(part.doc, classic, part.sid).bytes
      const root = readXmind(bytes, '图片.xmind').sheets[1].rootTopic
      expect(root.title).toBe('栽培计划')
      expect(root.image?.src).toMatch(/^xap:resources\/.+\.jpg$/)
      expect(root.image?.width).toBe(242)
      expect(root.image?.height).toBe(121)
    }
  })
})
