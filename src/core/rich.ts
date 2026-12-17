import type { Topic } from './model'
export type Run = { text: string; [key: string]: unknown }
export type RunStyle = {
  weight?: string
  italic?: boolean
  decoration?: string
  color?: string
  size?: number
  font?: string
}
export function titleRuns(title: string, raw: unknown): Run[] {
  if (
    Array.isArray(raw) &&
    raw.length <= 10000 &&
    raw.every((r) => r && typeof r.text === 'string') &&
    raw.map((r) => r.text).join('') === title
  )
    return raw
  return [{ text: title }]
}
const sameStyle = (a: Run, b: Run) => {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((k) => k === 'text' || a[k] === b[k])
}
export function compactRuns(input: Run[]): Run[] {
  const out: Run[] = []
  for (const run of input) {
    if (!run.text) continue
    const prev = out.at(-1)
    if (prev && sameStyle(prev, run)) prev.text += run.text
    else out.push({ ...run })
  }
  return out.length ? out : [{ text: '' }]
}
export function sliceRuns(input: Run[], from: number, until = Infinity) {
  const result: Run[] = []
  let offset = 0
  for (const run of input) {
    if (offset >= until) break
    const text = run.text.slice(Math.max(0, from - offset), Math.max(0, until - offset))
    if (text) result.push({ ...run, text })
    offset += run.text.length
  }
  return result
}
export const plainRuns = (rs: Run[]) => rs.map((r) => r.text).join('')
// A paste, find/replace or translation can change several runs at once.
// Preserve exact interior phrases as anchors. When a whole phrase changes,
// prefer word boundaries and never divide a composed character.
function reflowRuns(source: Run[], value: string) {
  if (!value || !source.length) return []
  if (source.length === 1) return [{ ...source[0], text: value }]
  const units =
    typeof Intl.Segmenter === 'function' && value.length < 10000
      ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)].map((item) => item.segment)
      : Array.from(value)
  const breaks = [0]
  for (const unit of units) breaks.push(breaks.at(-1)! + unit.length)
  const total = source.reduce((n, v) => n + v.text.length, 0)
  const output: Run[] = []
  let from = 0,
    amount = 0
  for (const [idx, run] of source.entries()) {
    if (from >= units.length) break
    amount += run.text.length
    const remaining = source.length - idx - 1
    const limit = units.length >= source.length ? units.length - remaining : units.length
    const ideal = Math.round((amount / total) * units.length)
    let cut = remaining ? Math.min(limit, Math.max(from + 1, ideal)) : units.length
    if (cut < units.length && /[a-z\d]/i.test(units[cut]) && /[a-z\d]/i.test(units[cut - 1])) {
      const span = Math.min(12, Math.max(2, Math.round((cut - from) * 0.65)))
      for (let off = 1; off <= span; off++) {
        const edge = [cut - off, cut + off].find(
          (n) =>
            n > from &&
            n <= limit &&
            n < units.length &&
            (!/[a-z\d]/i.test(units[n]) || !/[a-z\d]/i.test(units[n - 1])),
        )
        if (edge) {
          cut = edge
          break
        }
      }
    }
    output.push({ ...run, text: value.slice(breaks[from], breaks[cut]) })
    from = cut
  }
  return output
}
function revisedInterior(runs: Run[], text: string) {
  if (runs.length < 2 || !text || text.length * runs.length > 1200000) return reflowRuns(runs, text)
  const out: Run[] = []
  let index = 0,
    offset = 0
  for (const [i, run] of runs.entries()) {
    if (!run.text.trim()) continue
    const start = text.indexOf(run.text, offset)
    if (start < 0 || text.indexOf(run.text, start + run.text.length) >= 0) continue
    const fragment = text.slice(offset, start)
    if (fragment) out.push(...reflowRuns(i > index ? runs.slice(index, i) : [runs[i - 1] ?? run], fragment))
    out.push(run)
    offset = start + run.text.length
    index = i + 1
  }
  if (offset < text.length)
    out.push(...reflowRuns(index < runs.length ? runs.slice(index) : [runs.at(-1)!], text.slice(offset)))
  return out
}
export function reviseRuns(input: Run[], next: string) {
  const current = plainRuns(input)
  if (current === next) return input
  let start = 0,
    end = 0
  const max = Math.min(current.length, next.length)
  while (start < max && current[start] === next[start]) start++
  while (end < max - start && current[current.length - end - 1] === next[next.length - end - 1]) end++
  if (start > 0 && /[\uD800-\uDBFF]/.test(current[start - 1])) start--
  if (end > 0 && /[\uDC00-\uDFFF]/.test(current[current.length - end])) end--
  const before = sliceRuns(input, 0, start)
  const inherit =
    start + end === current.length ? (before.at(-1) ?? input[0]) : sliceRuns(input, start, start + 1)[0]
  return compactRuns([
    ...before,
    ...revisedInterior(
      start + end === current.length ? [inherit ?? { text: '' }] : sliceRuns(input, start, current.length - end),
      next.slice(start, next.length - end),
    ),
    ...sliceRuns(input, current.length - end),
  ])
}
export function formatRuns(
  input: Run[],
  from: number,
  until: number,
  patch: Record<string, string | undefined> | null,
) {
  const selected = sliceRuns(input, from, until)
  for (const r of selected) {
    if (!patch) {
      for (const k of Object.keys(r)) if (k !== 'text') delete r[k]
      continue
    }
    for (const [key, value] of Object.entries(patch)) {
      if (value == null) delete r[key]
      else r[key] = value
    }
  }
  return compactRuns([...sliceRuns(input, 0, from), ...selected, ...sliceRuns(input, until)])
}
export const styled = (runs: Run[]) => runs.some((r) => Object.keys(r).some((k) => k !== 'text'))
export function runStyle(run: Run): RunStyle {
  const obj = run.attributes && typeof run.attributes === 'object' ? { ...run.attributes, ...run } : run
  const field = (name: string) => (typeof obj[name] === 'string' ? (obj[name] as string) : undefined)
  const weight = field('fo:font-weight') ?? (obj.bold === true ? 'bold' : undefined)
  const slanted = field('fo:font-style') ?? (obj.italic === true ? 'italic' : undefined)
  const decor = field('fo:text-decoration') ?? (obj.underline === true ? 'underline' : undefined)
  const color = field('fo:color') ?? field('color')
  const font = field('fo:font-family')
  const size = parseFloat(field('fo:font-size') ?? '')
  return {
    weight: weight && /^(?:bold|normal|[1-9]00)$/.test(weight) ? weight : undefined,
    italic: slanted ? slanted === 'italic' : undefined,
    decoration:
      decor && /^(none|(?:underline|line-through)(?: (?:underline|line-through))?)$/.test(decor)
        ? decor
        : undefined,
    color: color && /^#(?:[\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.test(color) ? color : undefined,
    font: font && /^[\p{L}\d ._-]{1,60}$/u.test(font) ? font : undefined,
    size: Number.isFinite(size) ? Math.min(88, Math.max(8, size)) : undefined,
  }
}
export function runCss(run: Run) {
  const { weight, italic, decoration, color, font, size } = runStyle(run)
  return {
    fontWeight: weight,
    fontStyle: italic == null ? undefined : italic ? 'italic' : 'normal',
    textDecoration: decoration,
    color,
    fontFamily: font,
    fontSize: size,
  }
}
const escapeText = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
// Append plain paragraphs without rebuilding existing lists, link targets,
// embedded resources, fonts or private Xmind attributes. Model output only
// ever enters HTML after escaping. Leave unknown representations untouched.
export function appendedNotes(notes: Topic['notes'], text: string): NonNullable<Topic['notes']> {
  const prior = notes?.plain?.content?.replace(/\n$/, '') ?? ''
  const value = prior ? prior + '\n\n' + text : text
  const result: NonNullable<Topic['notes']> = { ...notes, plain: { ...notes?.plain, content: value + '\n' } }
  for (const key of ['realHTML', 'html']) {
    const box = notes?.[key]
    const original =
      typeof box === 'string' ? box : box && typeof box === 'object' && 'content' in box ? box.content : undefined
    if (typeof original !== 'string') continue
    const idx = original.search(/<\/body\s*>|<\/html\s*>/i)
    const head = idx < 0 ? original : original.slice(0, idx)
    const end = idx < 0 ? '' : original.slice(idx)
    const block = /<\/(?:p|li|div|[ou]l|h[1-6]|table|blockquote)\s*>\s*$/i.test(head)
    const separator = prior ? (block ? '<br/>' : '<br/><br/>') : ''
    const content = head + '<p>' + separator + escapeText(text).replace(/\r\n?|\n/g, '<br/>') + '</p>' + end
    result[key] = typeof box === 'string' ? content : { ...(box as object), content }
  }
  return result
}
export function richNote(runs: Run[]) {
  const html = runs
    .map((run) => {
      const style = runStyle(run)
      const css = [
        style.color && 'color:' + style.color,
        style.weight && 'font-weight:' + style.weight,
        style.italic && 'font-style:italic',
        style.decoration && 'text-decoration:' + style.decoration,
        style.size && 'font-size:' + style.size + 'pt',
        style.font && 'font-family:' + style.font,
      ]
        .filter(Boolean)
        .join(';')
      const text = escapeText(run.text).replaceAll('\n', '<br/>')
      return css ? '<span style="' + css + '">' + text + '</span>' : text
    })
    .join('')
  return {
    plain: { content: plainRuns(runs) + '\n' },
    ...(styled(runs) ? { realHTML: { content: '<p>' + html + '</p>' } } : {}),
  }
}
function hexFromCSS(color: string) {
  const found = color.match(/^rgb\(\s*(\d+)\D+(\d+)\D+(\d+)\s*\)$/)
  return found
    ? '#' +
        found
          .slice(1)
          .map((n) => Number(n).toString(16).padStart(2, '0'))
          .join('')
    : color
}
export function htmlNoteRuns(html: string): Run[] {
  if (!html || html.length > 1000000 || typeof document === 'undefined') return []
  // Inert template only. Never attach imported content, URLs or DOM elements
  // to a live document. Extract text and a short list of typographic styles.
  const template = document.createElement('template')
  template.innerHTML = html
  const runs: Run[] = []
  function read(el: Node, p: Record<string, string>, depth = 0) {
    if (depth > 80 || runs.length > 20000) return
    if (el.nodeType === 3) {
      runs.push({ ...p, text: el.nodeValue ?? '' })
      return
    }
    const tag = el.nodeName.toLowerCase()
    if (
      [
        'script',
        'style',
        'img',
        'iframe',
        'object',
        'head',
        'svg',
        'link',
        'meta',
        'template',
        'noscript',
      ].includes(tag)
    )
      return
    if (tag === 'br') {
      runs.push({ text: '\n' })
      return
    }
    const attributes = { ...p }
    const css = (el as HTMLElement).style
    if (tag === 'b' || tag === 'strong') attributes['fo:font-weight'] = 'bold'
    if (tag === 'i' || tag === 'em') attributes['fo:font-style'] = 'italic'
    if (tag === 's' || tag === 'del' || tag === 'strike') attributes['fo:text-decoration'] = 'line-through'
    if (tag === 'u') attributes['fo:text-decoration'] = 'underline'
    if (css?.color) attributes['fo:color'] = hexFromCSS(css.color)
    if (css?.fontWeight) attributes['fo:font-weight'] = css.fontWeight
    if (css?.fontStyle) attributes['fo:font-style'] = css.fontStyle
    if (css?.textDecoration) attributes['fo:text-decoration'] = css.textDecoration
    if (css?.fontFamily) attributes['fo:font-family'] = css.fontFamily.replaceAll('"', '')
    if (css?.fontSize) attributes['fo:font-size'] = css.fontSize
    el.childNodes.forEach((n) => read(n, attributes, depth + 1))
    if (
      ['p', 'div', 'li', 'h1', 'h2', 'h3', 'tr'].includes(tag) &&
      runs.length &&
      !runs.at(-1)?.text.endsWith('\n')
    )
      runs.push({ text: '\n' })
  }
  read(template.content, {})
  const result = compactRuns(runs)
  const last = result.at(-1)
  if (last) last.text = last.text.replace(/\n$/, '')
  if (result.length > 1 && !last?.text) result.pop()
  return result
}
export function noteRuns(node: Topic) {
  const plain = node.notes?.plain?.content?.replace(/\n$/, '')
  const raw = node.notes?.realHTML ?? node.notes?.html
  const html = typeof raw === 'string' ? raw : (raw as { content?: unknown })?.content
  if (typeof html === 'string') {
    const parsed = htmlNoteRuns(html)
    if (parsed.length && (plain == null || plainRuns(parsed) === plain)) return parsed
  }
  return [{ text: plain ?? '' }]
}
