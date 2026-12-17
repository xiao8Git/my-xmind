import { describe, it, expect } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { newSheet, newDoc, newTopic, setNote, noteOf } from '../src/core/model'
import { children, indexTree, insert } from '../src/core/tree'
import { fromTemplate } from '../src/core/templates'
import { decode, pack, unpack, utf8 } from '../src/io/archive'
import { parseXml } from '../src/io/xml'
import { readDocument, taskCsv } from '../src/io/text'
import { wordDocument } from '../src/io/docx'
import { excelWorkbook, parseCsv } from '../src/io/xlsx'
import { powerpoint } from '../src/io/pptx'
import { taskRows } from '../src/core/tasks'
function project() {
  const s = newSheet('计划表', '项目 <甲> & 乙'),
    doc = newDoc('测试', s)
  const a = newTopic('调研', {
    labels: ['客户', '调查'],
    zt: { task: { owner: '小王', progress: 30, start: '2026-01-02', due: '2026-01-05' } },
  })
  const b = newTopic('评审', {
    zt: { task: { progress: 100, start: '2026-01-06', due: '2026-01-06', milestone: true, dependsOn: [a.id] } },
    href: 'https://example.com/?a=1&b=2',
  })
  const c = newTopic('=1+2', { markers: [{ markerId: 'priority-2' }] })
  setNote(c, '第一行,"引号"\n第二行 <> &')
  insert(s.rootTopic, [a, b])
  insert(b, [c])
  doc.sheets.push(newSheet('清单', '内部项目'))
  return doc
}
function checkParts(bytes: Uint8Array) {
  for (const [key, data] of Object.entries(unpack(bytes)))
    if (/\.(xml|rels)$/.test(key)) expect(parseXml(decode(data)).documentElement).toBeTruthy()
}
describe('Office and tabular formats', () => {
  for (const fmt of ['docx', 'xlsx'])
    it('preserves ' + fmt + ' pages, hierarchy, unicode, tasks, and notes', () => {
      const doc = project(),
        file = fmt === 'docx' ? wordDocument(doc.sheets) : excelWorkbook(doc.sheets)
      checkParts(file)
      const result = readDocument(file, '导图.' + fmt)
      expect(result.name).toBe('导图')
      expect(result.sheets.map((s) => s.title)).toEqual(['计划表', '清单'])
      const root = result.sheets[0].rootTopic
      expect(root.title).toEqual(doc.sheets[0].rootTopic.title)
      const [a, b] = children(root)
      expect(a.title).toBe('调研')
      expect(a.zt?.task).toMatchObject({ owner: '小王', progress: 30, start: '2026-01-02', due: '2026-01-05' })
      expect(a.labels).toEqual(['客户', '调查'])
      expect(b.zt?.task?.milestone).toBe(true)
      expect(b.href).toBe('https://example.com/?a=1&b=2')
      expect(children(b)[0].title).toBe('=1+2')
      expect(noteOf(children(b)[0])).toBe('第一行,"引号"\n第二行 <> &')
      if (fmt === 'xlsx') {
        expect(b.zt?.task?.dependsOn).toEqual([a.id])
        expect(children(b)[0].markers?.[0].markerId).toBe('priority-2')
        expect(decode(unpack(file)['xl/worksheets/sheet1.xml'])).not.toContain('<f>')
      }
    })
  it('reads a foreign Word outline, list, and body without styles', () => {
    const bytes = pack({
      'word/document.xml': utf8(
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>标题</w:t></w:r></w:p><w:p><w:r><w:t>正文</w:t></w:r></w:p><w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t>清单</w:t></w:r></w:p></w:body></w:document>',
      ),
    })
    const root = readDocument(bytes, '外国文件.docx').sheets[0].rootTopic
    expect(root.title).toBe('标题')
    expect(noteOf(root)).toBe('正文')
    expect(children(root)[0].title).toBe('清单')
  })
  it('handles CSV escaping, embedded newlines, dates, tasks and plain structured tables', () => {
    expect(parseCsv('"x","a""b\nc"\r\n"y","2"')).toEqual([
      ['x', 'a"b\nc'],
      ['y', '2'],
    ])
    expect(() => parseCsv('"bad')).toThrow()
    const doc = project()
    const restored = readDocument(utf8(taskCsv(doc)), 'tasks.csv')
    expect(taskRows(restored.sheets[0], false).map((t) => t.progress)).toEqual([30, 100])
    const tree = readDocument(utf8('产品\t设计\tA\n产品\t设计\tB\n产品\t开发\tC'), 'x.tsv').sheets[0].rootTopic
    expect(children(children(tree)[0]).map((n) => n.title)).toEqual(['设计', '开发'])
    const tasks = readDocument(
      utf8('Name,Owner,Start Date,Due Date,Progress\nReview,王,2026/1/2,2026/1/9,0.7'),
      'work.csv',
    )
    expect(taskRows(tasks.sheets[0], false)[0]).toMatchObject({
      owner: '王',
      start: '2026-01-02',
      due: '2026-01-09',
      progress: 70,
    })
  })
  it('handles duplicate sheet names, arbitrary file names and leading formula-like text', () => {
    const doc = project()
    doc.sheets.push(newSheet('计划表'), newSheet('清单??*[]'), newSheet('History'))
    const data = readDocument(excelWorkbook(doc.sheets), 'Names.xlsx')
    expect(data.sheets.map((s) => s.title)).toEqual(['计划表', '清单', '计划表 (2)', '清单-----', 'History (2)'])
  })
  it('imports slide titles, notes, and text from an actual PPTX', async () => {
    const doc = fromTemplate(1)
    const pptx = await powerpoint(doc.sheets, doc.assets, doc.name)
    const output = readDocument(pptx, '新品发布计划.pptx')
    const root = output.sheets[0].rootTopic
    expect(children(root)[0].title).toBe(doc.sheets[0].rootTopic.title)
    expect(children(root).length).toBeGreaterThan(2)
    expect(noteOf(children(root)[0])).toBeTruthy()
    expect(indexTree(root).size).toBeGreaterThan(10)
    if (process.env.WRITE_EXAMPLES) {
      mkdirSync('.cache/office', { recursive: true })
      writeFileSync('.cache/office/项目规划.docx', wordDocument(doc.sheets))
      writeFileSync('.cache/office/项目计划.xlsx', excelWorkbook(doc.sheets))
      writeFileSync('.cache/office/项目汇报.pptx', pptx)
    }
  })
})
