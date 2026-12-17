import {
  type Doc,
  type Topic,
  type Sheet,
  newTopic,
  newDoc,
  newSheet,
  setNote,
  noteOf,
  taskProgress,
  setMarker,
  groups,
} from '../core/model'
import { children, groupOf, visit } from '../core/tree'
import { baseName, validateSheets, readXmind, MAX_DEPTH, MAX_TOPICS } from './xmind'
import { elems, first, parseXml, xmlEscape as esc, attrs, xmlHeader } from './xml'
import { readWord } from './docx'
import { readPowerpoint } from './office'
import { readExcel, parseCsv, rowsToSheets } from './xlsx'
import { decode, FILE_LIMIT, MAX_CONTENT, unpack } from './archive'

export function fromLines(value: string, defaultTitle = '中心主题') {
  const clean = value.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const list: Topic[] = []
  const stack: { node: Topic; level: number }[] = []
  let count = 0,
    headingLevel = 0
  const md = /^#{1,6}\s+/m.test(clean)
  const hasIndent = /^(?:\t| {2,})\S/m.test(clean)
  const lines = clean.split('\n')
  const minIndent = Math.min(
    8,
    ...lines
      .slice(0, 200)
      .filter((l) => /^ +\S/.test(l))
      .map((l) => l.match(/^ +/)![0].length),
  )
  const step = minIndent === 8 ? 2 : minIndent
  for (const raw of lines) {
    if (!raw.trim() || /^\s*(?:---+|\*\*\*+)\s*$/.test(raw)) continue
    const heading = raw.match(/^(#{1,6})\s+(.+)$/)
    const match = raw.match(/^(\s*)(?:[-*+]|\d+[.、)])\s+(.+)$/)
    let text = raw.trim()
    const previous = stack[stack.length - 1]?.node
    if (previous && text.startsWith('>')) {
      setNote(previous, (noteOf(previous) ? noteOf(previous) + '\n' : '') + text.replace(/^>\s?/, ''))
      continue
    }
    const indent = raw.match(/^\s*/)?.[0]?.replaceAll('\t', ' '.repeat(step)).length ?? 0
    let level = Math.floor(indent / step)
    if (heading) {
      level = heading[1].length - 1
      headingLevel = level + 1
      text = heading[2]
    } else if (match) {
      level += headingLevel
      text = match[2]
    } else if (md && previous) {
      setNote(previous, (noteOf(previous) ? noteOf(previous) + '\n' : '') + text)
      continue
    } else if (!hasIndent && !md) level = 0
    const todo = text.match(/^\[([ xX])\]\s*/)
    if (todo) text = text.slice(todo[0].length)
    const link = text.match(/^\[([^\]]+)\]\((.+)\)$/)
    if (link) text = link[1]
    const node = newTopic(text.replace(/^\*\*(.+)\*\*$/, '$1').replace(/<br\s*\/?>/gi, '\n'))
    if (link) node.href = link[2]
    if (todo) setMarker(node, 'task', todo[1] === ' ' ? 'task-start' : 'task-done')
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop()
    if (stack.length) groupOf(stack[stack.length - 1].node, 'attached').push(node)
    else list.push(node)
    stack.push({ node, level })
    if (++count > MAX_TOPICS || stack.length > MAX_DEPTH) throw new Error('文本过长或层级过深，请分段导入。')
  }
  const root = list.length === 1 ? list[0] : newTopic(defaultTitle, { children: { attached: list } })
  return { root, list }
}
function readOutline(text: string, freemind: boolean) {
  const doc = parseXml(text)
  const key = freemind ? 'node' : 'outline'
  const container = freemind ? doc.documentElement : first(doc.documentElement, 'body')
  let n = 0
  function walk(el: Element, depth: number): Topic {
    if (depth > MAX_DEPTH || ++n > MAX_TOPICS) throw new Error('大纲内容过多。')
    const node = newTopic(el.getAttribute(freemind ? 'TEXT' : 'text') ?? el.getAttribute('title') ?? '')
    const link = el.getAttribute(freemind ? 'LINK' : 'url')
    if (link) node.href = link
    if (el.getAttribute('FOLDED') === 'true') node.branch = 'folded'
    const note = el.getAttribute('_note') ?? first(el, 'richcontent')?.textContent
    if (note) setNote(node, note)
    const kids = elems(el, key)
    if (kids.length) node.children = { attached: kids.map((e) => walk(e, depth + 1)) }
    return node
  }
  return elems(container, key).map((e) => walk(e, 0))
}
export function readDocument(data: Uint8Array, filename: string): Doc {
  if (data.length > FILE_LIMIT) throw new Error('请选择小于 128 MB 的文件。')
  if (/\.(docx|xlsx|pptx)$/i.test(filename)) {
    const name = baseName(filename)
    const files = unpack(data)
    const sheets = /\.docx$/i.test(filename)
      ? readWord(files, name)
      : /\.pptx$/i.test(filename)
        ? readPowerpoint(files, name)
        : readExcel(files)
    return { name, source: 'text', assets: {}, sheets: validateSheets(sheets) }
  }
  if (/\.xmind$/i.test(filename) || (data[0] === 80 && data[1] === 75)) return readXmind(data, filename)
  if (data.length > MAX_CONTENT) throw new Error('文本超过 32 MB，请分段导入。')
  const name = baseName(filename),
    text = decode(data)
  const doc = newDoc(name)
  doc.source = 'text'
  if (/\.(?:csv|tsv)$/i.test(filename)) {
    const sheets = rowsToSheets(parseCsv(text), name)
    doc.sheets = validateSheets(sheets)
    return doc
  }
  if (filename.toLowerCase().endsWith('.json')) {
    const raw = JSON.parse(text)
    doc.sheets = validateSheets(Array.isArray(raw) ? raw : (raw.sheets ?? [raw]))
    return doc
  }
  if (/\.(?:opml|mm|xml)$/i.test(filename)) {
    const roots = readOutline(text, /\.mm$/i.test(filename) || /<map\b/.test(text))
    if (!roots.length) throw new Error('文件中没有找到大纲主题。')
    if (roots.length === 1) doc.sheets[0].rootTopic = roots[0]
    else doc.sheets[0].rootTopic = newTopic(name, { children: { attached: roots } })
  } else {
    if (!/\.(?:txt|md|markdown)$/i.test(filename))
      throw new Error('不支持此文件类型。可打开 .xmind、Markdown、纯文本、OPML、FreeMind 或 Xmind JSON。')
    const sections = text.split(/\n<!-- zhitu-sheet:([a-f0-9]+) -->\n/).filter((_, i) => i % 2 === 0)
    doc.sheets = sections.map((section, i) => {
      const sheet = newSheet('画布 ' + (i + 1))
      sheet.rootTopic = fromLines(section, name).root
      return sheet
    })
  }
  validateSheets(doc.sheets)
  return doc
}
export function markdown(sheet: Pick<Sheet, 'rootTopic'>) {
  const lines: string[] = []
  visit(sheet.rootTopic, ({ node, depth }) => {
    const prefix = depth ? '  '.repeat(depth - 1) + '- ' : '# '
    const progress = taskProgress(node)
    const title = node.title.replaceAll('\n', '<br>')
    const label = node.href && !node.href.startsWith('xap:') ? '[' + title + '](' + node.href + ')' : title
    lines.push(prefix + (progress != null ? (progress >= 100 ? '[x] ' : '[ ] ') : '') + label)
    const note = noteOf(node)
    if (note) for (const line of note.split('\n')) lines.push('  '.repeat(depth) + '> ' + line)
  })
  return lines.join('\n') + '\n'
}
export function plainText(nodes: Topic[]) {
  const lines: string[] = []
  nodes.forEach((n) =>
    visit(n, ({ node, depth }) => lines.push('\t'.repeat(depth) + node.title.replaceAll('\n', ' '))),
  )
  return lines.join('\n')
}
export function writeOutline(sheet: Sheet, freemind = false) {
  function walk(t: Topic): string {
    const name = freemind ? 'node' : 'outline'
    const params = freemind
      ? { TEXT: t.title, LINK: t.href, FOLDED: t.branch === 'folded' ? 'true' : undefined }
      : { text: t.title, url: t.href, _note: noteOf(t) || undefined }
    const note =
      freemind && noteOf(t)
        ? '<richcontent TYPE="NOTE"><html><body><p>' + esc(noteOf(t)) + '</p></body></html></richcontent>'
        : ''
    return (
      '<' +
      name +
      attrs(params) +
      '>' +
      note +
      groups
        .flatMap((g) => t.children?.[g] ?? [])
        .map(walk)
        .join('') +
      '</' +
      name +
      '>'
    )
  }
  const body = walk(sheet.rootTopic)
  return (
    xmlHeader +
    (freemind
      ? '<map version="1.0.1">' + body + '</map>'
      : '<opml version="2.0"><head><title>' + esc(sheet.title) + '</title></head><body>' + body + '</body></opml>')
  )
}
const csvCell = (v: unknown) =>
  '"' +
  String(v ?? '')
    .replace(/^(\s*[=+@-])/, "'$1")
    .replaceAll('"', '""') +
  '"'
export function taskCsv(doc: Doc) {
  const rows = [['工作表', '上级主题', '任务', '负责人', '开始日期', '截止日期', '进度', '优先级', '标签', '备注']]
  for (const s of doc.sheets)
    visit(s.rootTopic, ({ node, parent }) => {
      const task = node.zt?.task
      if (!task && taskProgress(node) == null) return
      rows.push([
        s.title,
        parent?.title ?? '',
        node.title,
        task?.owner ?? '',
        task?.start ?? '',
        task?.due ?? '',
        (taskProgress(node) ?? 0) + '%',
        node.markers?.find((m) => m.markerId.startsWith('priority-'))?.markerId.slice(9) ?? '',
        node.labels?.join('，') ?? '',
        noteOf(node),
      ])
    })
  return '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n')
}
export function listToRoot(nodes: Topic[]) {
  const root = newTopic('中心主题', { children: { attached: nodes } })
  return children(root).length === 1 ? nodes[0] : root
}
