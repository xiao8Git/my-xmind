import {
  type Assets,
  type Sheet,
  type Topic,
  newTopic,
  newSheet,
  noteOf,
  setNote,
  taskProgress,
} from '../core/model'
import { paragraphs, pieces } from '../core/manuscript'
import { visit } from '../core/tree'
import { xmlEscape as esc, xmlHeader, elems, first } from './xml'
import { officeFont, addLevel, descendants, packageOffice, part, relationships } from './office'

const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const tag = (key: string, value: string | number) => '<w:' + key + ' w:val="' + esc(value) + '"/>'
const normal = 'Normal'
function style(id: string, name: string, size: number, color: string, bold = false, level?: number) {
  const heading = level != null
  const isNormal = id === normal
  return (
    '<w:style w:type="paragraph" w:styleId="' +
    id +
    '"' +
    (isNormal ? ' w:default="1"' : '') +
    '>' +
    tag('name', name) +
    (isNormal ? '' : tag('basedOn', normal) + tag('next', normal)) +
    '<w:qFormat/><w:pPr>' +
    (heading || id === 'ZTSheet' ? '<w:keepNext/><w:keepLines/>' : '') +
    '<w:spacing w:before="' +
    (heading ? (level < 2 ? 230 : 110) : 30) +
    '" w:after="' +
    (heading ? 100 : 65) +
    '" w:line="320" w:lineRule="auto"/>' +
    (heading && level < 9 ? tag('outlineLvl', level) : '') +
    '</w:pPr>' +
    '<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="' +
    officeFont +
    '"/>' +
    (bold ? '<w:b/>' : '') +
    tag('color', color) +
    tag('sz', size) +
    tag('szCs', size) +
    '</w:rPr></w:style>'
  )
}
function text(s: string) {
  return (
    '<w:r><w:t xml:space="preserve">' +
    esc(s)
      .replace(/\r\n?|\n/g, '</w:t><w:br/><w:t xml:space="preserve">')
      .replace(/\t/g, '</w:t><w:tab/><w:t xml:space="preserve">') +
    '</w:t></w:r>'
  )
}
function paragraph(styleName: string, value: string, depth = 0, pageBreak = false) {
  return (
    '<w:p><w:pPr>' +
    tag('pStyle', styleName) +
    (pageBreak ? '<w:pageBreakBefore/>' : '') +
    (depth > 1 ? '<w:ind w:left="' + Math.min(4000, (depth - 1) * 265) + '"/>' : '') +
    '</w:pPr>' +
    text(value) +
    '</w:p>'
  )
}
export function wordDocument(sheets: Sheet[]) {
  let max = 8
  const contents: string[] = []
  for (const [i, sheet] of sheets.entries()) {
    contents.push(paragraph('ZTSheet', sheet.title, 0, i > 0))
    visit(sheet.rootTopic, ({ node, depth }) => {
      max = Math.max(max, depth)
      contents.push(paragraph(depth < 9 ? 'Heading' + (depth + 1) : 'ZTLevel' + depth, node.title, depth))
      const task = node.zt?.task
      const progress = taskProgress(node)
      const info = [
        task?.milestone ? '◆ 里程碑' : '',
        progress != null ? '进度 ' + progress + '%' : '',
        task?.owner ? '负责人 ' + task.owner : '',
        task?.start && task?.due
          ? task.start + ' 至 ' + task.due
          : task?.start
            ? '开始 ' + task.start
            : task?.due
              ? '截止 ' + task.due
              : '',
        node.labels?.map((s) => '#' + s).join('  '),
      ]
        .filter(Boolean)
        .join('     ')
      if (info) contents.push(paragraph('ZTTask', info, depth))
      const note = noteOf(node)
      if (note) contents.push(paragraph('ZTNote', note, depth))
      if (node.zt?.math) contents.push(paragraph('ZTFormula', node.zt.math, depth))
      if (node.href && /^(https?:|mailto:)/i.test(node.href)) contents.push(paragraph('ZTLink', node.href, depth))
    })
  }
  return packageWord(contents, max)
}
export function manuscriptWord(value: string) {
  const rows = paragraphs(value)
  if (!rows.length) throw new Error('请先填写导出内容。')
  const contents = rows.map((p) => {
    const kind =
      p.kind === 'heading'
        ? 'Heading' + p.level
        : p.kind === 'quote'
          ? 'ZTQuote'
          : p.kind === 'code'
            ? 'ZTCode'
            : normal
    const props =
      tag('pStyle', kind) +
      (p.kind === 'item'
        ? '<w:ind w:left="' + p.level * 365 + '" w:hanging="300"/>'
        : p.kind === 'quote'
          ? '<w:ind w:left="350"/>'
          : '')
    const inline =
      p.kind === 'code'
        ? text(p.text)
        : pieces(p.text)
            .map((piece) => {
              const attr = piece.code
                ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:color w:val="336A74"/>'
                : piece.strong
                  ? '<w:b/>'
                  : ''
              return attr
                ? text(piece.text).replace('<w:r>', '<w:r><w:rPr>' + attr + '</w:rPr>')
                : text(piece.text)
            })
            .join('')
    return '<w:p><w:pPr>' + props + '</w:pPr>' + (p.prefix ? text(p.prefix) : '') + inline + '</w:p>'
  })
  return packageWord(contents, 5)
}
function packageWord(contents: string[], max: number) {
  const styles = [
    style(normal, 'Normal', 22, '35435B'),
    style('ZTQuote', '引言和讲解', 22, '376075'),
    style('ZTCode', '代码', 20, '28645B'),
    style('ZTSheet', '画布名称', 21, '4B62C9', true),
    style('ZTNote', '主题备注', 21, '46556D'),
    style('ZTTask', '任务与标签', 19, '077B78'),
    style('ZTLink', '参考链接', 20, '325ACC'),
    style('ZTFormula', '公式源码', 22, '624A9F'),
  ]
  for (let i = 0; i <= max; i++) {
    styles.push(
      style(
        i < 9 ? 'Heading' + (i + 1) : 'ZTLevel' + i,
        i < 9 ? 'heading ' + (i + 1) : '主题 ' + i,
        [43, 31, 26, 24][i] ?? 22,
        i === 1 ? '3756C3' : i === 0 ? '152747' : '1F3556',
        i < 4,
        i,
      ),
    )
  }
  const body =
    xmlHeader +
    '<w:document xmlns:w="' +
    ns +
    '"><w:body>' +
    contents.join('') +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1240" w:right="1275" w:bottom="1240" w:left="1275" w:header="675" w:footer="675" w:gutter="0"/></w:sectPr></w:body></w:document>'
  return packageOffice(
    'word/document.xml',
    {
      'word/document.xml': body,
      'word/styles.xml': xmlHeader + '<w:styles xmlns:w="' + ns + '">' + styles.join('') + '</w:styles>',
      'word/_rels/document.xml.rels': relationships([['styles', 'styles.xml']]),
    },
    { 'word/document.xml': 'wordprocessingml.document.main', 'word/styles.xml': 'wordprocessingml.styles' },
  )
}
const attr = (el: Element | undefined, key = 'val') =>
  el?.getAttributeNS(ns, key) ?? el?.getAttribute('w:' + key) ?? ''
function levelOf(name: string) {
  const heading = name.match(/^(?:heading|标题|標題)\s*(\d{1,2})$/i)
  if (heading) return Number(heading[1]) - 1
  if (/^ZTLevel\d{1,3}$/.test(name)) return Number(name.slice(7))
  return /^(title|标题|標題)$/i.test(name) ? -1 : undefined
}
function outline(props: Element | undefined) {
  const level = attr(first(props, 'outlineLvl'))
  if (/^[0-8]$/.test(level)) return Number(level)
}
function readParagraph(p: Element) {
  return descendants(p, '*')
    .map((el) =>
      el.localName === 't' ? el.textContent : el.localName === 'br' ? '\n' : el.localName === 'tab' ? '\t' : '',
    )
    .join('')
}
function taskDetail(node: Topic, value: string) {
  for (const field of value.split(/ {5}/)) {
    const p = field.match(/^进度 (\d+)%$/)
    const dates = field.match(/^(\d{4}-\d{2}-\d{2})(?: 至 (\d{4}-\d{2}-\d{2}))?$/)
    if (field.startsWith('#')) {
      node.labels = field.slice(1).split(/  #/)
      continue
    }
    const task = ((node.zt ??= {}).task ??= {})
    if (field === '◆ 里程碑') task.milestone = true
    else if (p) task.progress = Math.min(100, Number(p[1]))
    else if (dates) {
      task.start = dates[1]
      if (dates[2]) task.due = dates[2]
    } else if (field.startsWith('开始 ')) task.start = field.slice(3)
    else if (field.startsWith('截止 ')) task.due = field.slice(3)
    else if (field.startsWith('负责人 ')) task.owner = field.slice(4)
  }
}
export function readWord(files: Assets, name: string): Sheet[] {
  const styles = new Map<string, number>()
  if (files['word/styles.xml']) {
    for (const def of elems(part(files, 'word/styles.xml'), 'style')) {
      const style = attr(def, 'styleId')
      const level = outline(first(def, 'pPr')) ?? levelOf(attr(first(def, 'name'))) ?? levelOf(style)
      if (level != null) styles.set(style, level)
    }
  }
  const paragraphs = descendants(part(files, 'word/document.xml'), 'p')
  if (paragraphs.length > 80000) throw new Error('文档段落过多，请先拆分。')
  const rows = paragraphs.map((p) => {
    const props = first(p, 'pPr')
    const style = attr(first(props, 'pStyle'))
    const numbering = first(props, 'numPr')
    const indent = attr(first(numbering, 'ilvl'))
    const level = outline(props) ?? styles.get(style) ?? levelOf(style)
    return { style, text: readParagraph(p), level, list: numbering ? Number(indent) || 0 : undefined }
  })
  const hierarchical = rows.some((r) => r.level != null)
  const sheets: Sheet[] = []
  const roots: Topic[] = [],
    stack: { node: Topic; level: number }[] = []
  let sheetTitle = '',
    count = 0,
    baseLevel = 0,
    current: Topic | undefined
  const finish = () => {
    if (!roots.length) return
    const sheet = newSheet(sheetTitle || '画布 ' + (sheets.length + 1), name, 'right')
    if (roots.length === 1) sheet.rootTopic = { ...roots[0], structureClass: sheet.rootTopic.structureClass }
    else sheet.rootTopic.children = { attached: [...roots] }
    sheets.push(sheet)
    roots.length = stack.length = 0
    current = undefined
    baseLevel = 0
  }
  for (const { style, text, level, list } of rows) {
    if (style === 'ZTSheet') {
      finish()
      sheetTitle = text.trim()
      continue
    }
    if (current) {
      if (style === 'ZTLink') {
        if (/^(?:https?:|mailto:)/i.test(text)) current.href = text
        continue
      }
      if (style === 'ZTFormula') {
        ;(current.zt ??= {}).math = text
        continue
      }
      if (style === 'ZTTask') {
        taskDetail(current, text)
        continue
      }
      if (style === 'ZTNote') {
        setNote(current, text)
        continue
      }
    }
    if (!text.trim() && level == null) continue
    if (hierarchical && level == null && list == null && current) {
      setNote(current, (noteOf(current) ? noteOf(current) + '\n' : '') + text.trim())
      continue
    }
    if (level != null) baseLevel = level
    current = newTopic(text.trim())
    addLevel(stack, roots, current, level ?? (list != null ? baseLevel + list + 1 : 0))
    if (++count > 30000) throw new Error('文档中的主题超过 3 万个。')
  }
  finish()
  if (!sheets.length) throw new Error('Word 文档中没有找到可读取的文字。')
  return sheets
}
