import { type Mark, markBox } from './sketch'
import { type Point, type Sheet, type Structure, type Topic, clamp, setStyle } from './model'
import { shapes } from './design'
import { children, visit } from './tree'

const key = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u200b]/gu, '')
type Box = ReturnType<typeof markBox>
type Label = { word: string; label: Mark; frame?: Mark; box: Box; center: Point }
const center = ({ x, y, w, h }: Box) => ({ x: x + w / 2, y: y + h / 2 })
function near(p: Point, b: Box) {
  return Math.hypot(Math.max(b.x - p.x, 0, p.x - b.x - b.w), Math.max(b.y - p.y, 0, p.y - b.y - b.h))
}
function analyze(marks: Mark[]) {
  const frames = marks
    .filter((m) => m.kind === 'box' || m.kind === 'oval')
    .map((m) => ({ m, b: markBox(m) }))
    .sort((a, b) => a.b.w * a.b.h - b.b.w * b.b.h)
  const used = new Set<Mark>()
  const labels = new Map<string, Label>()
  for (const mark of marks) {
    if (mark.kind !== 'text' || !mark.text?.trim()) continue
    const word = mark.text.trim(),
      name = key(word)
    if (labels.has(name) || !name) return
    const text = markBox(mark)
    const frame = frames.find((f) => near(center(text), f.b) < 4)
    if (frame && used.has(frame.m)) return
    if (frame) used.add(frame.m)
    const box = frame?.b ?? text
    labels.set(name, { word, label: mark, frame: frame?.m, box, center: center(box) })
  }
  if (labels.size < 2 || labels.size > 240) return
  function closest(p: Point) {
    let best = '',
      gap = 75
    for (const [name, l] of labels) {
      const d = near(p, l.box)
      if (d < gap) {
        best = name
        gap = d
      }
    }
    return best
  }
  const links = new Map<string, Map<string, Mark>>()
  const incoming = new Set<string>()
  for (const name of labels.keys()) links.set(name, new Map())
  for (const mark of marks) {
    if (mark.kind !== 'arrow' && mark.kind !== 'line') continue
    const a = closest(mark.points[0]),
      b = closest(mark.points.at(-1)!)
    if (!a || !b || a === b) continue
    links.get(a)!.set(b, mark)
    links.get(b)!.set(a, mark)
    if (mark.kind === 'arrow') incoming.add(b)
  }
  return { labels, links, incoming, allFramesUsed: used.size === frames.length }
}
// A drawing made with text, shapes and connectors is already structured.
// Only offer a local conversion if all labels form one unambiguous tree.
export function sketchOutline(marks: Mark[]) {
  if (marks.some((m) => m.kind === 'pen')) return
  const graph = analyze(marks)
  if (!graph || !graph.allFramesUsed) return
  const { labels, links, incoming } = graph
  if ([...links.values()].reduce((n, row) => n + row.size, 0) !== (labels.size - 1) * 2) return
  const candidates = [...labels.keys()].filter((k) => !incoming.has(k))
  const root = candidates.sort((a, b) => links.get(b)!.size - links.get(a)!.size)[0]
  if (!root) return
  const seen = new Set<string>()
  const lines: string[] = []
  function walk(name: string, depth: number) {
    if (seen.has(name) || depth > 30) return
    seen.add(name)
    lines.push((depth ? '  '.repeat(depth - 1) + '- ' : '# ') + labels.get(name)!.word)
    for (const next of links.get(name)!.keys()) walk(next, depth + 1)
  }
  walk(root, 0)
  return seen.size === labels.size ? lines.join('\n') : undefined
}
function matched(root: Topic, marks: Mark[]) {
  const drawing = analyze(marks)
  if (!drawing) return
  const seen = new Set<string>()
  let ok = true
  visit(root, ({ node }) => {
    const name = key(node.title)
    if (!drawing.labels.has(name) || seen.has(name)) ok = false
    seen.add(name)
  })
  if (ok && seen.size > 1) return drawing
}
export function sketchDirection(root: Topic, marks: Mark[]): Structure | undefined {
  const drawing = matched(root, marks)
  if (!drawing) return
  const pos = (node: Topic) => drawing.labels.get(key(node.title))!.center
  const center = pos(root)
  const points = children(root).map(pos)
  if (!points.length) return
  const dx = points.reduce((n, p) => n + Math.abs(p.x - center.x), 0)
  const dy = points.reduce((n, p) => n + Math.abs(p.y - center.y), 0)
  if (dy > dx && points.every((p) => p.y > center.y)) return 'down'
  if (dy > dx && points.every((p) => p.y < center.y)) return 'up'
  if (points.every((p) => p.x > center.x)) return 'right'
  if (points.every((p) => p.x < center.x)) return 'left'
  return 'mind'
}
export function applySketch(sheet: Sheet, marks: Mark[]) {
  const graph = matched(sheet.rootTopic, marks)
  if (!graph) throw new Error('草图上的文字与主题未能逐一对应，请改用自动排版。')
  const scale = 0.55
  sheet.zt = { ...sheet.zt, line: 'straight', rainbow: false, background: '#FFFFFF' }
  sheet.topicPositioning = 'free'
  visit(sheet.rootTopic, ({ node, parent }) => {
    const name = key(node.title)
    const { box, label, center, frame } = graph.labels.get(name)!
    const textSize = Math.round(label.size * scale)
    const stroke = frame ? Math.max(1, Math.round(frame.size * scale)) : 0
    const from = parent && graph.labels.get(key(parent.title))
    const edge = parent && graph.links.get(name)?.get(key(parent.title))
    if (from)
      node.position = {
        x: Math.round(center.x * scale) - Math.round(from.center.x * scale),
        y: Math.round(center.y * scale) - Math.round(from.center.y * scale),
      }
    const horiz = frame ? clamp(Math.round(((box.w - markBox(label).w) * scale) / 2) - 2, 4, 120) : 5
    const vert = frame ? clamp(Math.round((box.h * scale - textSize * 1.35) / 2), 3, 80) : 5
    const pad = (value: number) => Math.round(frame?.kind === 'oval' ? value * 0.56 : value) + 'pt'
    setStyle(node, {
      'fo:color': label.color,
      'fo:font-weight': '500',
      'fo:font-size': textSize + 'pt',
      'fo:text-align': 'center',
      'shape-class': shapes[frame?.kind === 'oval' ? 'ellipse' : frame ? 'round' : 'plain'][1],
      'fo:margin-left': pad(horiz),
      'fo:margin-right': pad(horiz),
      'fo:margin-top': pad(vert),
      'fo:margin-bottom': pad(vert),
      'svg:fill': frame ? '#FFFFFF' : 'none',
      'border-line-color': frame?.color ?? 'none',
      'border-line-width': stroke + 'pt',
      'line-color': edge?.color ?? frame?.color ?? label.color,
      'line-width': Math.max(1, Math.round((edge?.size ?? 4) * scale)) + 'pt',
    })
  })
}
