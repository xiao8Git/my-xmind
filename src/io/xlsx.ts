import {
  type Assets,
  type Sheet,
  type Topic,
  newTopic,
  newSheet,
  noteOf,
  setNote,
  taskProgress,
  setMarker,
  taskMarkers,
  clamp,
} from '../core/model'
import { groupOf, visit } from '../core/tree'
import { day, iso } from '../core/tasks'
import { xmlEscape as esc, xmlHeader, elems, first, body } from './xml'
import { rel, descendants, packageOffice, part, relationships, targets, relationId } from './office'

const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const headers = [
  '编号',
  '主题',
  '上级主题',
  '负责人',
  '开始日期',
  '截止日期',
  '进度',
  '优先级',
  '里程碑',
  '前置编号',
  '标签',
  '备注',
  '链接',
]
const widths = [12, 31, 21, 13, 15, 15, 10, 10, 10, 15, 19, 43, 25]
const excelEpoch = 25569
const styles =
  xmlHeader +
  '<styleSheet xmlns="' +
  ns +
  '">' +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>' +
  '<fonts count="3">' +
  [
    ['FF263A59', false],
    ['FFFFFFFF', true],
    ['FF2444AF', true],
  ]
    .map(
      ([color, bold]) =>
        '<font>' +
        (bold ? '<b/>' : '') +
        '<sz val="11"/><color rgb="' +
        color +
        '"/><name val="Microsoft YaHei"/></font>',
    )
    .join('') +
  '</fonts>' +
  '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  ['FF415AC4', 'FFF2F5FF']
    .map(
      (color) =>
        '<fill><patternFill patternType="solid"><fgColor rgb="' +
        color +
        '"/><bgColor indexed="64"/></patternFill></fill>',
    )
    .join('') +
  '</fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="6">' +
  [
    [0, 0, 0],
    [1, 2, 0],
    [2, 3, 0],
    [0, 0, 164],
    [0, 0, 9],
    [0, 0, 1],
  ]
    .map(
      ([font, fill, num]) =>
        '<xf numFmtId="' +
        num +
        '" fontId="' +
        font +
        '" fillId="' +
        fill +
        '" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1" applyAlignment="1">' +
        '<alignment vertical="center" wrapText="1" horizontal="' +
        (font === 1 || num ? 'center' : 'left') +
        '"/></xf>',
    )
    .join('') +
  '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
export function worksheetName(label: string, used: Set<string>) {
  const base = Array.from(
    label
      .replace(/[\\/?*[\]:\x00-\x1f]/g, '-')
      .replace(/^'+|'+$/g, '')
      .trim() || '画布',
  )
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '' : ' (' + n + ')'
    let name = base.slice(0, 31 - suffix.length).join('')
    while (name.length + suffix.length > 31) name = Array.from(name).slice(0, -1).join('')
    name = name.replace(/'+$/, '') + suffix
    const key = name.toLowerCase()
    if (!used.has(key) && key !== 'history') {
      used.add(key)
      return name
    }
  }
}
function entry(row: number, col: number, value: string | number, style = 0) {
  const start = '<c r="' + String.fromCharCode(65 + col) + row + '" s="' + style + '"'
  if (typeof value === 'number') return start + '><v>' + value + '</v></c>'
  if (value.length > 32767) throw new Error('第 ' + row + ' 行的文字超过 Excel 的 32767 字限制，请缩短后导出。')
  return (
    start +
    ' t="inlineStr"><is><t xml:space="preserve">' +
    esc(value.replace(/_x([0-9a-fA-F]{4})_/g, '_x005F_x$1_')) +
    '</t></is></c>'
  )
}
function excelDate(s?: string) {
  const date = s && day(s)
  return typeof date === 'number' ? date + excelEpoch : ''
}
function sheetXml(sheet: Sheet) {
  const rows = [
    '<row r="1" ht="29" customHeight="1">' + headers.map((h, j) => entry(1, j, h, 1)).join('') + '</row>',
  ]
  const numbers = new Map<string, string>()
  const indices = new Map<string, number>()
  visit(sheet.rootTopic, ({ node, parent }) => {
    const next = (indices.get(parent?.id ?? '') ?? 0) + 1
    indices.set(parent?.id ?? '', next)
    numbers.set(node.id, (parent ? numbers.get(parent.id) + '.' : '') + next)
  })
  visit(sheet.rootTopic, ({ node, parent, depth }) => {
    const task = node.zt?.task,
      progress = taskProgress(node)
    const priority = node.markers?.find((m) => m.markerId.startsWith('priority-'))?.markerId.slice(9)
    const row = rows.length + 1
    const cells = [
      numbers.get(node.id)!,
      node.title,
      parent?.title ?? '',
      task?.owner ?? '',
      excelDate(task?.start),
      excelDate(task?.due),
      progress != null ? progress / 100 : task ? 0 : '',
      priority && /^[1-7]$/.test(priority) ? +priority : '',
      task?.milestone ? '是' : '',
      task?.dependsOn
        ?.map((k) => numbers.get(k))
        .filter(Boolean)
        .join(', ') ?? '',
      node.labels?.join('，') ?? '',
      noteOf(node),
      /^(?:https?:|mailto:)/i.test(node.href ?? '') ? node.href! : '',
    ]
    const height = Math.min(
      390,
      Math.max(
        24,
        ...cells.map(
          (v, j) =>
            String(v)
              .split('\n')
              .reduce((n, line) => n + Math.ceil(Math.max(1, Array.from(line).length * 1.75) / widths[j]), 0) *
              17 +
            6,
        ),
      ),
    )
    rows.push(
      '<row r="' +
        row +
        '" ht="' +
        height +
        '" customHeight="1" outlineLevel="' +
        Math.min(7, depth) +
        '">' +
        cells
          .map((v, j) =>
            entry(row, j, v, j === 4 || j === 5 ? 3 : j === 6 ? 4 : j === 7 ? 5 : j <= 1 && depth < 2 ? 2 : 0),
          )
          .join('') +
        '</row>',
    )
  })
  return (
    xmlHeader +
    '<worksheet xmlns="' +
    ns +
    '"><sheetPr><outlinePr summaryBelow="0"/><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:M' +
    rows.length +
    '"/>' +
    '<sheetViews><sheetView workbookViewId="0" showGridLines="1"><pane xSplit="2" ySplit="1" topLeftCell="C2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="24" outlineLevelRow="7"/><cols>' +
    widths
      .map(
        (width, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + width + '" customWidth="1"/>',
      )
      .join('') +
    '</cols>' +
    '<sheetData>' +
    rows.join('') +
    '</sheetData><autoFilter ref="A1:M' +
    rows.length +
    '"/>' +
    '<pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup orientation="landscape" paperSize="8" fitToWidth="1" fitToHeight="0"/></worksheet>'
  )
}
export function excelWorkbook(sheets: Sheet[]) {
  const parts: Record<string, string> = { 'xl/styles.xml': styles }
  const types: Record<string, string> = {
    'xl/workbook.xml': 'spreadsheetml.sheet.main',
    'xl/styles.xml': 'spreadsheetml.styles',
  }
  const used = new Set<string>()
  const links: string[][] = []
  const repeatedTitles: string[] = []
  const items = sheets.map((s, i) => {
    const path = 'worksheets/sheet' + (i + 1) + '.xml'
    parts['xl/' + path] = sheetXml(s)
    types['xl/' + path] = 'spreadsheetml.worksheet'
    links.push(['worksheet', path])
    const name = worksheetName(s.title, used)
    repeatedTitles.push(
      '<definedName name="_xlnm.Print_Titles" localSheetId="' +
        i +
        '">' +
        esc("'" + name.replaceAll("'", "''") + "'!$1:$1") +
        '</definedName>',
    )
    return '<sheet name="' + esc(name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'
  })
  parts['xl/workbook.xml'] =
    xmlHeader +
    '<workbook xmlns="' +
    ns +
    '" xmlns:r="' +
    rel +
    '"><bookViews><workbookView/></bookViews><sheets>' +
    items.join('') +
    '</sheets><definedNames>' +
    repeatedTitles.join('') +
    '</definedNames></workbook>'
  parts['xl/_rels/workbook.xml.rels'] = relationships([...links, ['styles', 'styles.xml']])
  return packageOffice('xl/workbook.xml', parts, types)
}

export function parseCsv(text: string) {
  const rows: string[][] = []
  let cell = '',
    row: string[] = [],
    quoted = false
  const input = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const sep = input.slice(0, input.indexOf('\n') < 0 ? 500 : input.indexOf('\n')).includes('\t') ? '\t' : ','
  for (let i = 0; i <= input.length; i++) {
    const c = input[i]
    if (c === '"' && (quoted || !cell)) {
      if (quoted && input[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && (c === sep || c === '\n' || c === undefined)) {
      row.push(cell)
      cell = ''
      if (row.length > 1024) throw new Error('CSV 文件列数过多。')
      if (c !== sep) {
        if (row.some((v) => v.trim())) rows.push(row)
        row = []
        if (rows.length > 30001) throw new Error('CSV 文件超过 3 万行。')
      }
    } else if (c !== undefined) cell += c
  }
  if (quoted) throw new Error('CSV 引号不完整，请检查原始文件。')
  return rows
}
function dateText(text: string, offset: number) {
  const raw = text
    .trim()
    .replace(/[年月./]/g, '-')
    .replace(/日/g, '')
  const date = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s|T|$)/)
  if (date) {
    const s = date[1] + '-' + date[2].padStart(2, '0') + '-' + date[3].padStart(2, '0')
    const n = day(s)
    if (n != null && iso(n) === s) return s
  }
  if (/^\d+(?:\.\d+)?$/.test(raw) && +raw >= 1 && +raw < 2957000) return iso(Math.floor(+raw) - offset)
}
function pct(text: string) {
  const n = Number(text.replace(/[%％]/g, ''))
  if (!Number.isFinite(n)) return /已完成|完成|done|true|yes|✓/i.test(text) ? 100 : 0
  return clamp(Math.round(n * (/[%％]/.test(text) || n > 1 ? 1 : 100)), 0, 100)
}
const headerNames = [
  ['编号', '序号', 'wbs', 'id'],
  ['主题', '任务', '任务名称', '任务标题', '标题', '内容', '名称', 'title', 'topic', 'task', 'taskname', 'name'],
  ['上级主题', '父主题', '分组', '分类', 'parent', 'category', 'group'],
  ['负责人', '责任人', '执行人', 'owner', 'assignee', 'person'],
  ['开始日期', '开始时间', '开始', 'start', 'startdate'],
  ['截止日期', '结束日期', '截止时间', '完成日期', '到期日期', '截止', 'due', 'end', 'duedate', 'enddate'],
  ['进度', '完成进度', '进度%', '完成率', '状态', 'progress', 'status', '%complete'],
  ['优先级', 'priority'],
  ['里程碑', 'milestone'],
  ['前置编号', '前置任务', '依赖', 'predecessors', 'dependencies'],
  ['标签', 'labels', 'tags'],
  ['备注', '说明', 'notes', 'description', 'note'],
  ['链接', 'url', 'link', 'href'],
  ['工作表', '画布', 'sheet', 'worksheet'],
]
function headerMap(row: string[]) {
  const titles = row.map((s) => s?.toLowerCase().replace(/\s/g, '') ?? '')
  return headerNames.map((keys) => titles.findIndex((n) => keys.includes(n)))
}
export function rowsToSheets(rows: string[][], name: string, offset = excelEpoch) {
  const header = rows.slice(0, 10).findIndex((r) => headerMap(r)[1] >= 0)
  if (header < 0) {
    // A table without a task or title header is interpreted as one path
    // per row. Adjacent rows with common parents share a branch.
    const sheet = newSheet(name, name, 'right')
    const parents = new Map<Topic, Map<string, Topic>>()
    let count = 0
    for (const row of rows) {
      let node = sheet.rootTopic
      const levels = row.filter((v) => v?.trim())
      for (const [i, text] of levels.entries()) {
        let keyed = parents.get(node)
        if (!keyed) {
          keyed = new Map()
          parents.set(node, keyed)
        }
        let next = keyed.get(text)
        if (!next || i === levels.length - 1) {
          if (++count > 30000 || i > 254) throw new Error('表格内容过多，请先拆分再导入。')
          next = newTopic(text)
          groupOf(node, 'attached').push(next)
          keyed.set(text, next)
        }
        node = next
      }
    }
    return count ? [sheet] : []
  }
  const cols = headerMap(rows[header])
  const groups = new Map<string, string[][]>()
  for (const r of rows.slice(header + 1)) {
    const label = r[cols[13]] || name
    let group = groups.get(label)
    if (!group) {
      group = []
      groups.set(label, group)
    }
    group.push(r)
    if (groups.size > 512) throw new Error('工作表过多，请先拆分。')
  }
  const sheets: Sheet[] = []
  for (const [label, items] of groups) {
    const sheet = newSheet(label, label, 'right')
    const ids = new Map<string, Topic>()
    const names = new Map<string, Topic>()
    const roots: Topic[] = []
    const output = items.flatMap((row) => {
      const cell = (j: number) => row[cols[j]] ?? ''
      const code = cell(0).trim(),
        title = cell(1),
        parent = cell(2)
      if (!title && !code) return []
      const node = newTopic(title)
      if (code && !ids.has(code)) ids.set(code, node)
      names.set(title, node)
      const owner = cell(3),
        start = dateText(cell(4), offset),
        due = dateText(cell(5), offset)
      const progress = pct(cell(6)),
        priority = cell(7).match(/^[pP]?([1-7])$/)?.[1]
      const milestone = /^(?:是|true|1|y|yes|✓|◆)$/i.test(cell(8))
      const references = cell(9)
        .split(/[,，;；、]/)
        .map((s) => s.trim())
        .filter(Boolean)
      if (owner || start || due || cell(6) || milestone || references.length) {
        node.zt = {
          task: {
            progress,
            ...(owner ? { owner } : {}),
            ...(start ? { start } : {}),
            ...(due ? { due } : {}),
            ...(milestone ? { milestone } : {}),
          },
        }
        node.markers = [{ markerId: taskMarkers[Math.round(progress / 12.5)] }]
      }
      if (priority) setMarker(node, 'priority', 'priority-' + priority)
      if (cell(10))
        node.labels = cell(10)
          .split(/[，,;；]/)
          .map((s) => s.trim())
          .filter(Boolean)
      if (cell(11)) setNote(node, cell(11))
      if (/^(https?:|mailto:)/i.test(cell(12))) node.href = cell(12)
      return [{ node, parent, code, references }]
    })
    if (!output.length) continue
    const namedGroups = new Map<string, Topic>()
    const up = new Map<Topic, Topic>()
    for (const { node, parent, code, references } of output) {
      const path = /^\d+(?:\.\d+)+$/.test(code) ? code.slice(0, code.lastIndexOf('.')) : ''
      let p = path ? ids.get(path) : undefined
      if (!p && parent) {
        p = names.get(parent) ?? namedGroups.get(parent)
        if (!p) {
          p = newTopic(parent)
          namedGroups.set(parent, p)
          roots.push(p)
        }
      }
      if (p) {
        let ancestor: Topic | undefined = p,
          depth = 0
        while (ancestor && ancestor !== node && depth++ < 256) ancestor = up.get(ancestor)
        if (ancestor) p = undefined
      }
      if (p) {
        groupOf(p, 'attached').push(node)
        up.set(node, p)
      } else roots.push(node)
      if (node.zt?.task && references.length) {
        node.zt.task.dependsOn = references
          .map((s) => ids.get(s)?.id ?? names.get(s)?.id)
          .filter((v): v is string => !!v && v !== node.id)
      }
    }
    if (roots.length === 1 && output[0].code === '1')
      sheet.rootTopic = { ...roots[0], structureClass: sheet.rootTopic.structureClass }
    else sheet.rootTopic.children = { attached: roots }
    sheets.push(sheet)
  }
  return sheets
}
const xtext = (el?: Element) =>
  descendants(el, 't')
    .map((n) => n.textContent)
    .join('')
    .replace(/_x([\da-f]{4})_/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
export function readExcel(files: Assets) {
  const book = part(files, 'xl/workbook.xml'),
    links = targets(files, 'xl/workbook.xml')
  const strings = files['xl/sharedStrings.xml'] ? elems(part(files, 'xl/sharedStrings.xml'), 'si').map(xtext) : []
  const delta = /^(1|true)$/i.test(first(book, 'workbookPr')?.getAttribute('date1904') ?? '') ? 1462 : 0
  const sheets: Sheet[] = []
  let count = 0,
    characters = 0
  for (const [i, x] of descendants(book, 'sheet').entries()) {
    const path = links.get(relationId(x))
    if (!path || !path.startsWith('xl/worksheets/')) continue
    const raw = part(files, path)
    const rows: string[][] = []
    for (const row of elems(first(raw, 'sheetData'), 'row')) {
      const list: string[] = []
      for (const c of elems(row, 'c')) {
        const col = c.getAttribute('r')?.match(/^[A-Z]+/i)?.[0]
        const j = col
          ? Array.from(col.toUpperCase()).reduce((a, k) => a * 26 + k.charCodeAt(0) - 64, 0) - 1
          : list.length
        if (j > 1023) continue
        const type = c.getAttribute('t')
        const raw = body(c, 'v')
        const value =
          type === 'inlineStr' ? xtext(first(c, 'is')) : type === 's' ? (strings[Number(raw)] ?? '') : raw
        if ((characters += value.length) > 16777216) throw new Error('Excel 文本内容过多，请拆分工作表。')
        if (value) list[j] = value
      }
      if (list.length) rows.push(list)
      if (++count > 31000) throw new Error('表格行数过多，请拆分工作表。')
    }
    if (rows.length)
      sheets.push(...rowsToSheets(rows, x.getAttribute('name') || '工作表 ' + (i + 1), excelEpoch - delta))
  }
  if (!sheets.length) throw new Error('Excel 文件中没有可读取的主题。')
  return sheets
}
