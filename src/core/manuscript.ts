import { newTopic, setNote } from './model'

// A deliberately small, inert subset of Markdown. The same parsed content
// feeds preview, native Office files, and editable Xmind speaker notes.
export interface Paragraph {
  kind: 'heading' | 'body' | 'item' | 'quote' | 'code'
  level: number
  prefix: string
  text: string
}
export type LinePiece = { text: string; strong?: boolean; code?: boolean }
export function pieces(text: string): LinePiece[] {
  const out: LinePiece[] = []
  let pos = 0
  for (const match of text.matchAll(/\*\*([^*\n]+)\*\*|__([^_\n]+)__|\x60([^\x60\n]+)\x60/g)) {
    if (match.index > pos) out.push({ text: text.slice(pos, match.index) })
    out.push({ text: match[1] ?? match[2] ?? match[3], ...(match[3] ? { code: true } : { strong: true }) })
    pos = match.index + match[0].length
  }
  if (pos < text.length) out.push({ text: text.slice(pos) })
  return out
}
const content = (s: string) =>
  pieces(s)
    .map((p) => p.text)
    .join('')
export function paragraphs(value: string) {
  if (value.length > 250000) throw new Error('内容过长，请分段导出。')
  const output: Paragraph[] = []
  let code = false
  for (const raw of value.replace(/\r\n?/g, '\n').split('\n')) {
    const s = raw.trim()
    if (/^(?:\x60{3}|~~~)/.test(s)) {
      code = !code
      continue
    }
    if (!code && (!s || /^[-_*]{3,}$/.test(s))) continue
    if (output.length >= 5000) throw new Error('段落较多，请分段导出。')
    const heading = s.match(/^(#{1,6})\s+(.+)/)
    const item = raw.match(/^(\s*)([-+*•·]|\d+[.、)])\s+(.+)/)
    if (code) output.push({ kind: 'code', level: 0, prefix: '', text: raw })
    else if (heading) output.push({ kind: 'heading', level: heading[1].length, prefix: '', text: heading[2] })
    else if (s.startsWith('>')) output.push({ kind: 'quote', level: 0, prefix: '', text: s.slice(1).trim() })
    else if (item)
      output.push({
        kind: 'item',
        level: 1 + Math.min(8, Math.floor(item[1].replaceAll('\t', '  ').length / 2)),
        prefix: /\d/.test(item[2]) ? item[2] + ' ' : '• ',
        text: item[3],
      })
    else output.push({ kind: 'body', level: 0, prefix: '', text: s })
  }
  return output
}
export interface ScriptPage {
  title: string
  points: string[]
  notes: string
}
export interface Script {
  title: string
  pages: ScriptPage[]
}
export function readScript(value: string, fallback = '演示讲稿'): Script {
  const lines = paragraphs(value)
  let title = fallback || '演示讲稿'
  if (lines[0]?.kind === 'heading' && lines[0].level === 1) title = content(lines.shift()!.text)
  const pages: ScriptPage[] = []
  let page: ScriptPage | undefined
  let speaking = false
  const start = (name: string) => {
    if (pages.length >= 200) throw new Error('讲稿超过 200 页，请分批导出。')
    if (name.length > 500) throw new Error('页标题过长，请将详细内容放入讲稿。')
    const next = { title: name, points: [], notes: '' }
    pages.push(next)
    speaking = false
    return next
  }
  for (const block of lines) {
    const text = content(block.text).trim()
    if (!text) continue
    const speaker = text.match(
      /^(?:讲稿|口播|讲解|讲者备注|演讲者备注|演讲稿|speaker notes|notes|旁白)\s*(?:[：:]\s*|$)(.*)/i,
    )
    if (block.kind === 'heading' && !speaker && block.level <= 2) {
      page = start(text)
      continue
    }
    page ??= start(title)
    if (/^(?:要点|本页要点|页面要点|幻灯片内容|key points)\s*[：:]?$/i.test(text)) {
      speaking = false
      continue
    }
    if (speaker) speaking = true
    if (block.kind === 'item' && !speaking) {
      if (text.length > 1000) throw new Error('要点过长，请把长段文字移到讲稿中。')
      page.points.push(text)
    } else {
      const note = speaker ? speaker[1] : block.prefix + text
      if (note) page.notes += (page.notes ? '\n' : '') + note
    }
  }
  if (!pages.length && value.trim()) start(title)
  if (!pages.length) throw new Error('请先填写讲稿。')
  return { title, pages }
}
export function scriptTree(script: Script) {
  const list = script.pages.map((page) => {
    const topic = newTopic(page.title)
    if (page.points.length) topic.children = { attached: page.points.map((p) => newTopic(p)) }
    if (page.notes) setNote(topic, page.notes)
    return topic
  })
  const root = newTopic(script.title, { children: { attached: list } })
  return { root, list: [root] }
}
// Split long slide content without removing words, numeric values or notes.
// Avoid breaking a paired surrogate or an emoji sequence between slides.
export const visualLength = (s: string) =>
  Array.from(s).reduce((n, ch) => n + (/[\x20-\x7E]/.test(ch) ? 0.55 : 1), 0)
export function wrapPoint(text: string, limit: number) {
  const lines: string[] = []
  const chars =
    typeof Intl.Segmenter === 'function'
      ? Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (i) => i.segment)
      : Array.from(text)
  let from = 0,
    width = 0,
    space = -1
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]
    width += visualLength(ch)
    if (/\s|[.。,，、：；!?！？]/.test(ch)) space = i
    if (width <= limit || i === from) continue
    const end = space > from + (i - from) * 0.65 && space < i ? space + 1 : i
    lines.push(chars.slice(from, end).join(''))
    from = end
    i = end - 1
    width = 0
    space = -1
  }
  if (from < chars.length) lines.push(chars.slice(from).join(''))
  return lines
}
export function scriptSlides(script: Script) {
  const pages: ScriptPage[] = []
  for (const page of script.pages) {
    const points = page.points.flatMap((p) => wrapPoint(p, 54))
    if (visualLength(page.title) > 80) throw new Error('页标题超过 80 个全角字，请缩短后再导出幻灯片。')
    for (let i = 0; i < Math.max(1, points.length); i += 4) {
      if (pages.length >= 300) throw new Error('幻灯片超过 300 页，请分批处理。')
      pages.push({
        title: page.title + (i ? '  ·  续 ' + (i / 4 + 1) : ''),
        points: points.slice(i, i + 4),
        notes: i ? '' : page.notes,
      })
    }
  }
  return pages
}
export const titleSize = (s: string) => (visualLength(s) > 48 ? 23 : visualLength(s) > 28 ? 29 : 36)
export const pointSize = (s: string) => (visualLength(s) > 32 ? 19 : 22)
