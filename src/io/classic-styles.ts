import { type Properties, type Sheet, type Style, type Topic, id } from '../core/model'
import { compactRuns, plainRuns, richNote, noteRuns, runStyle, styled, type Run } from '../core/rich'
import { decode } from './archive'
import { attrs, first, parseXml, xmlEscape as esc } from './xml'

const SVG = 'http://www.w3.org/2000/svg'
export const dimension = (el: Element | undefined, key: string) =>
  el?.getAttributeNS(SVG, key) ?? el?.getAttribute('svg:' + key) ?? el?.getAttribute(key)
const standard: Record<string, string> = {
  [SVG]: 'svg',
  'http://www.w3.org/1999/XSL/Format': 'fo',
  'http://www.w3.org/1999/xlink': 'xlink',
  'http://www.w3.org/1999/xhtml': 'xhtml',
}
function properties(el: Element) {
  return Object.fromEntries(
    Array.from(el.attributes, (a) => {
      const prefix = a.namespaceURI && standard[a.namespaceURI]
      return [prefix ? prefix + ':' + a.localName : a.name, a.value]
    }),
  )
}

export function readStyles(bytes?: Uint8Array, generate = id) {
  const styles = new Map<string, Style>()
  const themes = new Map<string, NonNullable<Sheet['theme']>>()
  if (!bytes) return { styles, themes }
  const doc = parseXml(decode(bytes))
  const masters = new Map<string, Element>()
  const bases = new Map<string, string>()
  for (const style of doc.getElementsByTagNameNS('*', 'style')) {
    const type = style.getAttribute('type') || 'topic'
    const key = style.getAttribute('id') || generate()
    if (type === 'theme') {
      masters.set(key, style)
      continue
    }
    const props = first(style, type + '-properties')
    const parent = style.getAttribute('based-on') ?? style.getAttribute('parent-style-id')
    if (parent) bases.set(key, parent)
    styles.set(key, { id: key, type, properties: props ? properties(props) : {} })
  }
  // Some classic workbooks base a named style on another automatic style.
  // Keep the relationships in the XML and resolve them for display only.
  const resolved = new Set<string>()
  function inherit(key: string, remaining = 64): Properties {
    const current = styles.get(key)
    if (!current) return {}
    if (resolved.has(key) || !remaining) return current.properties
    resolved.add(key)
    const parent = bases.get(key)
    if (parent) current.properties = { ...inherit(parent, remaining - 1), ...current.properties }
    return current.properties
  }
  for (const key of styles.keys()) inherit(key)
  for (const [key, master] of masters) {
    const theme: Record<string, unknown> = { id: key, title: master.getAttribute('name') || '' }
    for (const ref of master.getElementsByTagNameNS('*', 'default-style')) {
      const family = ref.getAttribute('style-family')
      const style = styles.get(ref.getAttribute('style-id') ?? '')
      if (!family || !style || family === 'prototype' || Object.hasOwn(Object.prototype, family)) continue
      theme[family] = { type: style.type, styleId: style.id, properties: { ...style.properties } }
    }
    themes.set(key, theme)
  }
  return { styles, themes }
}
export function legacyNote(el: Element, styles: Map<string, Style>): Topic['notes'] {
  const plain = first(el, 'plain')?.textContent ?? ''
  const html = first(el, 'html')
  if (!html) return plain ? { plain: { content: plain } } : undefined
  const runs: Run[] = []
  const read = (node: Node, attributes: Properties, depth: number) => {
    if (depth > 60 || runs.length > 30000) return
    if (node.nodeType === 3 || node.nodeType === 4) {
      const text = node.nodeValue ?? ''
      if (!text || (node.parentElement?.localName === 'html' && !text.trim())) return
      runs.push({ ...attributes, text })
      return
    }
    if (node.nodeType !== 1) return
    const tag = node as Element
    if (['script', 'style', 'iframe', 'object', 'embed'].includes(tag.localName)) return
    if (tag.localName === 'br') {
      runs.push({ text: '\n' })
      return
    }
    const type = styles.get(tag.getAttribute('style-id') ?? '')
    const props = { ...attributes, ...type?.properties }
    if (tag.localName === 'b' || tag.localName === 'strong') props['fo:font-weight'] = 'bold'
    if (tag.localName === 'i' || tag.localName === 'em') props['fo:font-style'] = 'italic'
    if (tag.localName === 'u') props['fo:text-decoration'] = 'underline'
    tag.childNodes.forEach((n) => read(n, props, depth + 1))
    if (tag.localName === 'p' || tag.localName === 'div' || tag.localName === 'li') runs.push({ text: '\n' })
  }
  read(html, {}, 0)
  if (runs.at(-1)?.text === '\n') runs.pop()
  const clean = compactRuns(runs)
  const text = plainRuns(clean)
  if (!text && !plain) return
  const note = richNote(clean)
  return { ...note, plain: { content: plain || text } }
}
type AddStyle = (s: Style | undefined, type: string) => string | undefined
export function noteXml(node: Topic, addStyle: AddStyle) {
  const plain = esc(node.notes?.plain?.content)
  const runs = noteRuns(node)
  if (!styled(runs)) return '<notes><plain>' + plain + '</plain></notes>'
  const chunks: string[] = []
  for (const run of runs) {
    const r = runStyle(run)
    const props: Properties = {}
    if (r.size) props['fo:font-size'] = r.size + 'pt'
    if (r.font) props['fo:font-family'] = r.font
    if (r.color) props['fo:color'] = r.color
    if (r.italic !== undefined) props['fo:font-style'] = r.italic ? 'italic' : 'normal'
    if (r.weight) props['fo:font-weight'] = r.weight
    if (r.decoration) props['fo:text-decoration'] = r.decoration
    const key = Object.keys(props).length ? addStyle({ id: '', properties: props }, 'text') : undefined
    const open = key ? '<xhtml:span style-id="' + key + '">' : ''
    chunks.push(
      run.text
        .split('\n')
        .map((t) => open + esc(t) + (key ? '</xhtml:span>' : ''))
        .join('</xhtml:p><xhtml:p>'),
    )
  }
  return '<notes><plain>' + plain + '</plain><html><xhtml:p>' + chunks.join('') + '</xhtml:p></html></notes>'
}

export const themeRoles = [
  'map',
  'centralTopic',
  'mainTopic',
  'subTopic',
  'summaryTopic',
  'floatingTopic',
  'calloutTopic',
  'boundary',
  'summary',
  'relationship',
  'importantTopic',
  'minorTopic',
  'expiredTopic',
]
export class ClassicThemes {
  automatic: string[] = []
  masters: string[] = []
  private readonly keys = new Map<string, string>()
  constructor(private readonly references: Map<string, string> = new Map()) {}
  add(sheet: Sheet) {
    const theme = sheet.theme
    if (!theme) return
    const signature = JSON.stringify(theme)
    const known = this.keys.get(signature)
    if (known) return known
    const key = this.references.get(signature) ?? id()
    this.references.set(signature, key)
    this.keys.set(signature, key)
    const links: string[] = []
    for (const family of themeRoles) {
      const info = theme[family] as { properties?: Properties } | undefined
      if (!info?.properties || typeof info.properties !== 'object') continue
      const type = family.endsWith('Topic') ? 'topic' : family
      const ref = id()
      this.automatic.push(
        '<style' + attrs({ id: ref, type }) + '><' + type + '-properties' + attrs(info.properties) + '/></style>',
      )
      links.push('<default-style' + attrs({ 'style-family': family, 'style-id': ref }) + '/>')
    }
    this.masters.push(
      '<style' +
        attrs({ type: 'theme', id: key, name: typeof theme.title === 'string' ? theme.title : undefined }) +
        '><theme-properties>' +
        links.join('') +
        '</theme-properties></style>',
    )
    return key
  }
  toString() {
    return this.masters.length
      ? '<automatic-styles>' +
          this.automatic.join('') +
          '</automatic-styles><master-styles>' +
          this.masters.join('') +
          '</master-styles>'
      : ''
  }
}
