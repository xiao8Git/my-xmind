import { type Assets, type Sheet, type Topic, newTopic, newSheet, setNote } from '../core/model'
import { groupOf } from '../core/tree'
import { decode, utf8, pack, MAX_CONTENT } from './archive'
import { parseXml, xmlEscape as esc, xmlHeader, elems } from './xml'

const pkg = 'http://schemas.openxmlformats.org/package/2006'
// Generate native documents with an installed CJK typeface on each host.
// In particular, substituting a missing Windows face on macOS can pick
// unrelated display and handwriting fonts for consecutive runs.
export const officeFont =
  typeof navigator === 'undefined' || /Mac|iPhone|iPad/i.test(navigator.platform) || !navigator.platform
    ? 'PingFang SC'
    : /Win/i.test(navigator.platform)
      ? 'Microsoft YaHei'
      : 'Noto Sans CJK SC'
export const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
export function relationships(items: string[][]) {
  return (
    xmlHeader +
    '<Relationships xmlns="' +
    pkg +
    '/relationships">' +
    items
      .map(
        ([type, path], i) =>
          '<Relationship Id="rId' + (i + 1) + '" Type="' + rel + '/' + type + '" Target="' + esc(path) + '"/>',
      )
      .join('') +
    '</Relationships>'
  )
}
export function packageOffice(root: string, parts: Record<string, string>, types: Record<string, string>) {
  const files: Assets = {
    '_rels/.rels': utf8(relationships([['officeDocument', root]])),
    '[Content_Types].xml': utf8(
      xmlHeader +
        '<Types xmlns="' +
        pkg +
        '/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        Object.entries(types)
          .map(
            ([name, type]) =>
              '<Override PartName="/' +
              esc(name) +
              '" ContentType="application/vnd.openxmlformats-officedocument.' +
              type +
              '+xml"/>',
          )
          .join('') +
        '</Types>',
    ),
  }
  for (const [key, value] of Object.entries(parts)) files[key] = utf8(value)
  return pack(files)
}
export function part(files: Assets, name: string) {
  const bytes = Object.hasOwn(files, name) ? files[name] : undefined
  if (!bytes || bytes.length > MAX_CONTENT)
    throw new Error('无法读取 Office 文档中的 ' + name + '，文件缺失或过大。')
  return parseXml(decode(bytes)).documentElement
}
export const descendants = (el: Element | undefined, tag: string) =>
  el ? Array.from(el.getElementsByTagNameNS('*', tag)) : []
export function targets(files: Assets, root: string) {
  const prefix = root.substring(0, root.lastIndexOf('/') + 1),
    name = root.slice(prefix.length)
  const path = prefix + '_rels/' + name + '.rels'
  const result = new Map<string, string>()
  if (files[path])
    for (const link of elems(part(files, path), 'Relationship')) {
      if (link.getAttribute('TargetMode') === 'External') continue
      const key = link.getAttribute('Id'),
        target = link.getAttribute('Target')
      if (!key || !target || /^(?:\w+:|\/\/)/.test(target)) continue
      const location = new URL(target, 'https://local.invalid/' + root).pathname.slice(1)
      if (Object.hasOwn(files, location)) result.set(key, location)
    }
  return result
}
export const relationId = (el: Element) => el.getAttributeNS(rel, 'id') || el.getAttribute('r:id') || ''
export function addLevel(stack: { node: Topic; level: number }[], roots: Topic[], node: Topic, level: number) {
  while (stack.length && stack[stack.length - 1].level >= level) stack.pop()
  if (stack.length > 256) throw new Error('大纲层级超过 256 层。')
  const parent = stack.at(-1)?.node
  if (parent) groupOf(parent, 'attached').push(node)
  else roots.push(node)
  stack.push({ node, level })
}
function slideLines(el: Element) {
  return descendants(el, 'sp').flatMap((shape) => {
    const name = descendants(shape, 'cNvPr')[0]?.getAttribute('name')
    if (name && ['ZT Page', 'ZT Number', 'ZT Breadcrumb'].includes(name)) return []
    const kind = descendants(shape, 'ph')[0]?.getAttribute('type')
    if (kind && ['sldNum', 'dt', 'ftr', 'hdr'].includes(kind)) return []
    const size = Math.max(
      0,
      ...descendants(shape, 'rPr')
        .slice(0, 500)
        .map((v) => Number(v.getAttribute('sz')) || 0),
    )
    return descendants(shape, 'p')
      .map((paragraph) => ({
        text: descendants(paragraph, 't')
          .map((v) => v.textContent)
          .join('')
          .trim(),
        level: name === 'ZT Detail' ? 1 : Number(descendants(paragraph, 'pPr')[0]?.getAttribute('lvl') || 0),
        weight: ['title', 'ctrTitle'].includes(kind ?? '') ? 1e8 : size,
      }))
      .filter((v) => v.text)
  })
}
export function readPowerpoint(files: Assets, name: string): Sheet[] {
  const root = 'ppt/presentation.xml'
  const presentation = part(files, root)
  const links = targets(files, root)
  const pages = descendants(presentation, 'sldId')
    .map((n) => links.get(relationId(n)))
    .filter((v): v is string => !!v)
  if (!pages.length || pages.length > 1000) throw new Error('未找到幻灯片，或文件超过 1000 页。')
  const sheet = newSheet('幻灯片', name, 'right')
  let count = 0
  for (const [i, key] of pages.entries()) {
    const lines = slideLines(part(files, key))
    const title = lines.reduce((best, row, j) => (row.weight > lines[best].weight ? j : best), 0)
    const node = newTopic(lines[title]?.text ?? '第 ' + (i + 1) + ' 页')
    const stack: { node: Topic; level: number }[] = [],
      roots: Topic[] = []
    for (const [j, line] of lines.entries()) {
      if (j === title) continue
      if (++count > 30000) throw new Error('幻灯片文字过多，请拆分后再导入。')
      addLevel(stack, roots, newTopic(line.text), line.level + 1)
    }
    if (roots.length) node.children = { attached: roots }
    const notes = [...targets(files, key).values()].find((v) => v.startsWith('ppt/notesSlides/notesSlide'))
    if (notes)
      setNote(
        node,
        slideLines(part(files, notes))
          .map((l) => l.text)
          .join('\n'),
      )
    groupOf(sheet.rootTopic, 'attached').push(node)
  }
  return [sheet]
}
