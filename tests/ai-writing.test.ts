import { describe, it, expect } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { readScript, scriptSlides, paragraphs, pieces } from '../src/core/manuscript'
import { newDoc, noteOf } from '../src/core/model'
import { scriptPowerpoint } from '../src/io/pptx'
import { manuscriptWord } from '../src/io/docx'
import { readDocument } from '../src/io/text'
import { proposalTree, prepare, parseProposal } from '../src/io/proposals'
import { decode, unpack } from '../src/io/archive'
import { parseXml } from '../src/io/xml'
import { checkedArchive } from '../src/io/compatibility'
import { writingView } from '../src/ui/AiWriting'

const plan =
  '# 春季读书会 · 让每一位读者参与讨论\n\n' +
  '## 先听听大家想读什么\n' +
  '- 在线提交一段推荐语\n- 现场交换读书卡片\n- 用投票结果确定下次书目\n' +
  '> 请大家拿出推荐卡。书名之外，还可以写下最想问作者的一个问题。\n\n' +
  '## 会后留下共同的阅读笔记\n' +
  '1. 用一个问题概括全场讨论\n2. 记录 <观点> & 分歧\n3. 参与者补充下次选题\n4. 确认下一次活动时间\n' +
  '> 在结束前，邀请两位读者各自说出一条收获。\n> 下次见！'
const article =
  '# 阅读分享会\n\n读书会将由 **12 位读者** 共同准备。\n## 共同设计问题\n- 选出最想讨论的章节\n- 记录 <观点> & 分歧\n  - 为每个人留出时间\n> 你如何看待主人公的选择？\n## 下期推荐\n把推荐写在卡片上。\n'
function validate(bytes: Uint8Array) {
  const files = unpack(bytes)
  for (const [k, v] of Object.entries(files)) {
    if (/\.(?:xml|rels)$/.test(k)) expect(parseXml(decode(v)).documentElement).toBeTruthy()
    if (k.endsWith('.rels')) expect(decode(v)).not.toContain('TargetMode="External"')
  }
  return files
}
describe('AI 讲稿和写作结果的演示与文档导出', () => {
  it('按页解析讲解和列点，兼容常见的模型标签，不将讲稿挂到最后一条要点上', () => {
    const script = readScript(plan)
    expect(script.pages).toHaveLength(2)
    expect(script.pages[1].points).toHaveLength(4)
    expect(script.pages[1].notes).toBe('在结束前，邀请两位读者各自说出一条收获。\n下次见！')
    expect(
      readScript('## 页名\n**本页要点**：\n- 检查书目\n**讲稿**：今天开始。\n- 用问题开场。').pages[0],
    ).toMatchObject({ title: '页名', points: ['检查书目'], notes: '今天开始。\n• 用问题开场。' })
    const { root, nodes } = proposalTree(plan, 'speech', '原图')
    expect(root.title).toBe(script.title)
    expect(noteOf(nodes[0])).toBe(script.pages[0].notes)
    expect(noteOf(nodes[0].children!.attached![2])).toBe('')
    const doc = newDoc('试用')
    const { id: sid, rootTopic } = doc.sheets[0]
    const result = prepare(
      doc,
      { sid, tid: rootTopic.id, title: '原图' },
      'speech',
      parseProposal(plan, 'speech', { refs: [], scope: 'none', text: '' }, doc),
      'sheet',
      { theme: 'aurora', structure: 'mind' },
    )
    expect(result.doc.sheets[1].rootTopic.title).toBe(script.title)
    for (const classic of [false, true]) checkedArchive(result.doc, classic, result.sid)
    expect(writingView(plan, '源文件', true).pages?.[0].title).toBe(script.pages[0].title)
  })
  it('过长页面拆分时不截字、备注只附在对应第一页', () => {
    const long = '四季里去郊外漫步，探访每一处人文风景。'.repeat(9) + '🏞️'
    const view = readScript('## 风景\n- ' + long + '\n- 二\n- 三\n- 四\n- 五\n> 备注内容')
    const pages = scriptSlides(view)
    expect(pages.length).toBeGreaterThan(1)
    expect(pages.flatMap((p) => p.points).join('')).toBe(long + '二三四五')
    expect(pages.map((p) => p.notes).join('')).toBe('备注内容')
    expect(writingView('## ' + long, '', true).error).toContain('缩短')
    expect(writingView('', '', true).error).toContain('讲稿')
  })
  it('讲稿导出为可编辑 PPTX，屏幕内容与演讲者备注互相独立，能重新打开', async () => {
    const script = readScript(plan)
    const bytes = await scriptPowerpoint(script)
    const files = validate(bytes)
    expect(decode(files['ppt/slides/slide1.xml'])).toContain(script.pages[0].points[0])
    expect(decode(files['ppt/slides/slide1.xml'])).not.toContain('请大家拿出推荐卡')
    expect(decode(files['ppt/notesSlides/notesSlide1.xml'])).toContain('请大家拿出推荐卡')
    const doc = readDocument(bytes, '分享会.pptx')
    const slides = doc.sheets[0].rootTopic.children!.attached!
    expect(slides.map((p) => p.title)).toEqual(script.pages.map((p) => p.title))
    expect(slides[1].children?.attached?.map((p) => p.title)).toEqual(script.pages[1].points)
    expect(noteOf(slides[0])).toBe(script.pages[0].notes)
    if (process.env.WRITE_EXAMPLES) {
      mkdirSync('.cache/office', { recursive: true })
      writeFileSync('.cache/office/讲稿.pptx', bytes)
    }
  })
  it('Word 保留多级标题、缩进和正文加粗，标记及外链均处理为文本', () => {
    const bytes = manuscriptWord(article)
    const xml = decode(validate(bytes)['word/document.xml'])
    expect(xml).toContain('w:val="Heading2"')
    expect(xml).toContain('w:left="730"')
    expect(xml).toContain('<w:b/>')
    expect(xml).not.toContain('**')
    expect(xml).toContain('&lt;观点&gt; &amp; 分歧')
    expect(readDocument(bytes, 'test.docx').sheets[0].rootTopic.title).toBe('阅读分享会')
    expect(paragraphs(article)[2].level).toBe(2)
    expect(pieces('文字**粗体**')).toEqual([{ text: '文字' }, { text: '粗体', strong: true }])
    const untrusted = decode(
      validate(manuscriptWord('[外部](file:///not-open)\n<img src="bad"/>'))['word/document.xml'],
    )
    expect(untrusted).not.toContain('<img')
    expect(untrusted).toContain('file:///not-open')
    if (process.env.WRITE_EXAMPLES) {
      mkdirSync('.cache/office', { recursive: true })
      writeFileSync('.cache/office/文章.docx', bytes)
    }
  })
})
