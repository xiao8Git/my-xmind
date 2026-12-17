import { type Topic, type ChildGroup, type Point, clamp, safeNumber, noteOf, taskProgress } from '../core/model'
import { type Run, type RunStyle, runStyle, titleRuns } from '../core/rich'
import { extension, TASK } from '../core/extensions'
import { day } from '../core/tasks'
import { fontWeight, numeric, type Look, type DesignState } from '../core/design'
export type Side = 'left' | 'right' | 'up' | 'down'
export interface Box extends Point {
  w: number
  h: number
}
export interface TopicBox extends Box {
  node: Topic
  group: ChildGroup | 'root'
  depth: number
  look: Look
  side: Side
  lines: string[]
  richLines?: RichPiece[][]
  noteLines?: string[]
  noteHeight: number
  taskInfo?: {
    caption: string
    progress: number
    paused: boolean
    w: number
    h: number
    duration?: string
    badgeWidth?: number
  }
  lineHeight: number
  textWidth: number
  textHeight: number
  prefix: number
  suffix: number
  icons: string[]
  labels: { label: string; width: number; x: number; y: number }[]
  picture?: Box
  textLeft: number
  textTop: number
  contentTop: number
  contentX: number
  contentW: number
  extraHeight: number
  extraWidth: number
  innerH: number
  numbering: string
}
let context: CanvasRenderingContext2D | null | undefined
const sizes = new Map<string, number>()
export function textSize(
  text: string,
  size: number,
  bold: boolean | number = false,
  font = 'system-ui',
  italic = false,
) {
  if (!text) return 0
  if (context === undefined) {
    context =
      typeof document === 'undefined' || navigator.userAgent.includes('jsdom')
        ? null
        : document.createElement('canvas').getContext('2d')
  }
  const f =
    (italic ? 'italic ' : '') +
    (typeof bold === 'number' ? bold + ' ' : bold ? '600 ' : '400 ') +
    size +
    'px ' +
    font
  const key = f + '\n' + text
  const known = sizes.get(key)
  if (known != null) return known
  let width = 0
  if (context) {
    context.font = f
    width = context.measureText(text).width
  } else {
    for (const c of text) width += (c.charCodeAt(0) > 255 ? 1 : 0.61) * size
  }
  if (sizes.size > 12000) sizes.clear()
  sizes.set(key, width)
  return width
}
export function wrapText(value: string, max: number, look: Look) {
  const lines: string[] = []
  const measure = (s: string) => textSize(s, look.size, look.fontWeight, look.font, look.italic)
  for (const paragraph of value.replace(/\r\n?/g, '\n').split('\n')) {
    if (paragraph.length < 480 && measure(paragraph) <= max) {
      lines.push(paragraph)
      continue
    }
    let current = ''
    let used = 0
    const tokens = paragraph.match(/[a-zA-Z0-9_'-]{1,40}|./gu) ?? []
    function append(s: string, w: number) {
      if (used + w > max && current) {
        lines.push(current.trimEnd())
        current = ''
        used = 0
      }
      current += s
      used += w
    }
    for (const token of tokens) {
      const w = measure(token)
      if (w > max && token.length > 1) for (const c of token) append(c, measure(c))
      else append(token, w)
    }
    lines.push(current)
  }
  return lines.length ? lines : ['']
}
interface RichPiece extends RunStyle {
  text: string
}
function styledLines(runs: Run[], max: number, look: Look) {
  const lines: RichPiece[][] = [[]]
  let size = look.size,
    used = 0,
    widest = 0
  function newline() {
    widest = Math.max(widest, used)
    lines.push([])
    used = 0
  }
  for (const run of runs) {
    const style = runStyle(run)
    const point = style.size ?? look.size
    const heavy = fontWeight(style.weight, look.fontWeight)
    const font = style.font ? '"' + style.font + '",' + look.font : look.font
    size = Math.max(size, point)
    let piece: RichPiece | undefined
    function append(text: string) {
      const width = textSize(text, point, heavy, font, style.italic ?? look.italic)
      if (width > max && Array.from(text).length > 1) {
        for (const ch of text) append(ch)
        return
      }
      if (used && used + width > max) {
        newline()
        piece = undefined
      }
      if (!piece) {
        piece = { ...style, text: '' }
        lines[lines.length - 1].push(piece)
      }
      used += width
      piece.text += text
    }
    for (const part of run.text.replace(/\r\n?/g, '\n').match(/[A-Za-z0-9_-]{1,35}|\n|./gu) ?? []) {
      if (part === '\n') {
        newline()
        piece = undefined
      } else append(part)
    }
  }
  return { lines, size, width: Math.ceil(Math.max(used, widest)) }
}
export function measureTopic(
  node: Topic,
  look: Look,
  d: DesignState,
  depth: number,
  group: TopicBox['group'],
  numbering = '',
): TopicBox {
  const root = depth === 0,
    main = depth === 1
  const simple = ['plain', 'line', 'doubleLine'].includes(look.shape) && look.fill === 'none'
  const compact = d.compact
  const p = look.properties
  const native = look.native
  const padX = native ? (root ? 29 : main ? 18 : 6) : simple ? 8 : root ? 25 : main ? 17 : 13
  const padY =
    (native ? (root ? 14 : main ? 10 : 6) : simple ? 5 : root ? 17 : main ? 12 : 8) * (compact ? 0.72 : 1)
  const margin = (field: string, base: number) =>
    numeric(p['fo:margin-' + field] ?? p['padding-' + field], base, 0, 300)
  const pl = margin('left', padX),
    pr = margin('right', padX),
    pt = margin('top', padY),
    pb = margin('bottom', padY)
  const lineScale = native ? (/[\u2e80-\u9fff\uac00-\ud7a3\uff00-\uffef]/u.test(node.title) ? 1.4 : 1.17) : 1.42
  const heightOf = (size: number) => {
    const lh = p['fo:line-height']
    return Math.ceil(
      lh?.endsWith('%')
        ? (size * numeric(lh, lineScale * 100, 90, 500)) / 100
        : numeric(lh, size * lineScale, size * 0.9, size * 5),
    )
  }
  let lineHeight = heightOf(look.size)
  const task = node.zt?.task
  const paused = !!node.markers?.some((m) => m.markerId === 'task-pause')
  const pct = taskProgress(node)
  const nativeCard = !!(native && d.showTasks && task && extension(node, TASK))
  const icons = []
  if (node.zt?.audio) icons.push('audio')
  if (node.href && node.href !== node.zt?.audio?.src)
    icons.push(node.href.startsWith('xap:') ? 'attachment' : 'link')
  if (noteOf(node) || node.notes?.html) icons.push('note')
  if (Array.isArray(node.comments) && node.comments.length) icons.push('comment')
  const prefix =
    (node.zt?.icon ? Math.max(18, look.size + 3) + 8 : 0) + Math.min(10, node.markers?.length ?? 0) * 22
  const widthHint = clamp(safeNumber(node.customWidth, root ? 320 : main ? 245 : 222), 16, 6000)
  const decoration =
    native && node.customWidth ? prefix + (icons.length ? icons.length * 20 + (nativeCard ? 11 : 3) : 0) : 0
  const width = Math.max(14, widthHint - (native && node.customWidth ? pl + pr + decoration : 0))
  const transform = (text: string) =>
    look.transform === 'uppercase'
      ? text.toLocaleUpperCase()
      : look.transform === 'lowercase'
        ? text.toLocaleLowerCase()
        : look.transform === 'capitalize'
          ? text.replace(/\b\p{Ll}/gu, (c) => c.toLocaleUpperCase())
          : text
  const rich =
    node.attributedTitle && node.title
      ? styledLines(
          [
            ...(numbering ? [{ text: numbering }] : []),
            ...titleRuns(node.title, node.attributedTitle).map((r) => ({ ...r, text: transform(r.text) })),
          ],
          width,
          look,
        )
      : undefined
  const lines = rich
    ? rich.lines.map((row) => row.map((span) => span.text).join(''))
    : wrapText(numbering + transform(node.title || ' '), width, look)
  if (rich) lineHeight = heightOf(rich.size)
  const textWidth = rich
    ? Math.max(14, rich.width)
    : lines.reduce(
        (n, line) => Math.max(n, Math.ceil(textSize(line, look.size, look.fontWeight, look.font, look.italic))),
        14,
      )
  const textHeight = !node.title && node.image && !numbering && native ? 0 : lineHeight * lines.length
  let taskInfo: TopicBox['taskInfo']
  if (nativeCard && task) {
    const fmt = (date: string) => date.replace(/^(\d{4})-0?(\d\d?)-0?(\d\d?)$/, '$1年$2月$3日')
    const begin = task.start,
      end = task.due ?? begin
    const a = begin && day(begin),
      b = end && day(end)
    const duration = (typeof a === 'number' && typeof b === 'number' ? Math.max(1, b - a + 1) : 1) + ' 天'
    const caption = begin && end ? fmt(begin) + ' - ' + fmt(end) : end ? fmt(end) : ''
    const badgeWidth = Math.max(36, Math.ceil(textSize(duration, 12, false, look.font)) + 16)
    taskInfo = {
      caption,
      progress: clamp(Math.round(pct ?? 0), 0, 100),
      paused,
      duration,
      badgeWidth,
      w: Math.max(200, Math.ceil(textSize(caption, 12, false, look.font)) + badgeWidth + 10),
      h: 70,
    }
  } else if (d.showTasks && !d.autoTasks && (task || pct != null || paused)) {
    const owner = Array.from(task?.owner?.trim() ?? '')
    const name = owner.length > 12 ? owner.slice(0, 11).join('') + '…' : owner.join('')
    const a = task?.start,
      b = task?.due
    const dates = a && b && a !== b ? a + ' – ' + (a.slice(0, 4) === b.slice(0, 4) ? b.slice(5) : b) : a || b || ''
    const caption = [task?.milestone ? '◆' : '', name, dates].filter(Boolean).join('  ')
    taskInfo = {
      caption,
      progress: clamp(Math.round(pct ?? 0), 0, 100),
      paused,
      w: Math.max(124, Math.ceil(textSize(caption, 12, false, look.font)) + 4),
      h: caption ? 42 : 23,
    }
  } else if (task) icons.push('task')
  const suffix = icons.length ? icons.length * 20 + 3 : 0
  const labels = (node.labels ?? []).slice(0, 8).map((raw) => {
    const label = raw.length > 24 ? raw.slice(0, 23) + '…' : raw
    return { label, width: Math.ceil(textSize(label, 12)) + 14, x: 0, y: 0 }
  })
  let picture: TopicBox['picture']
  if (node.image) {
    const w = clamp(safeNumber(node.image.width, 140), 16, 4000)
    const h = clamp(safeNumber(node.image.height, 96), 16, 4000)
    const f = native ? 1 : Math.min(1, 400 / w, 320 / h)
    picture = { x: 0, y: 0, w: w * f, h: h * f }
  }
  const noteLines =
    node.notesDisplay === 'block' && noteOf(node)
      ? wrapText(noteOf(node).slice(0, 2400), Math.max(width, 200), { ...look, size: 13, bold: false })
      : undefined
  if (noteLines && noteLines.length > 10) noteLines.splice(10, noteLines.length - 10, '…')
  const noteHeight = noteLines?.length ? noteLines.length * 20 + 14 : 0
  const noteWidth = noteLines?.reduce((n, s) => Math.max(n, Math.ceil(textSize(s, 13, false, look.font))), 0) ?? 0
  const placement = node.image?.align ?? node.zt?.imagePosition ?? node.image?.placement
  const beside = picture && (placement === 'left' || placement === 'right')
  const gap = textHeight && picture ? 9 : 0
  const visualWidth = beside && picture ? picture.w + gap : 0
  const imageHeight = picture ? (beside ? Math.max(0, picture.h - textHeight) : picture.h + gap) : 0
  const innerH = textHeight + noteHeight + (taskInfo?.h ?? 0) + (!native && labels.length ? 26 : 0) + imageHeight
  const labelWidth = labels.reduce((n, l) => n + l.width + 4, 0) - 4
  const widthBase = Math.max(
    taskInfo?.w ?? 0,
    noteWidth,
    (textHeight ? textWidth + prefix + suffix : 0) + visualWidth,
    native ? 0 : labelWidth,
    picture?.w ?? 0,
    native ? 12 : root ? 76 : main ? 38 : 12,
  )
  let w = Math.ceil(Math.max(widthBase + pl + pr, node.customWidth && native ? widthHint : 0)),
    h = Math.ceil(innerH + pt + pb)
  if (look.shape === 'ellipse' || look.shape === 'cloud') {
    w *= 1.15
    h *= 1.23
  }
  if (look.shape === 'circle') w = h = Math.ceil(Math.hypot(widthBase, innerH) + Math.max(pl + pr, pt + pb))
  if (look.shape === 'diamond') {
    w *= 1.55
    h *= 1.62
  }
  if (['hexagon', 'pill', 'roundedHexagon', 'corner', 'parallelogram'].includes(look.shape)) w += 12
  if (look.shape === 'elliptic') h += 14
  if (look.shape === 'stack') {
    h += 7
    w += 7
  }
  const contentW = Math.max(
    widthBase,
    Math.min(w - pl - pr, node.customWidth && native ? widthHint - pl - pr : widthBase),
  )
  const contentX = (w - contentW + pl - pr) / 2
  if (nativeCard && taskInfo) taskInfo.w = contentW
  const top = (h - innerH + pt - pb) / 2
  const textTop = top + (beside ? imageHeight / 2 : placement === 'bottom' ? 0 : imageHeight)
  const space = contentW - textWidth - prefix - suffix - visualWidth
  const textLeft =
    contentX +
    (beside && placement === 'left' ? visualWidth : 0) +
    (look.align === 'left' ? 0 : look.align === 'right' ? space : space / 2)
  if (picture) {
    picture.x = beside
      ? contentX + (placement === 'left' ? 0 : contentW - picture.w)
      : contentX + (contentW - picture.w) / 2
    picture.y =
      top + (beside ? Math.max(0, textHeight - picture.h) / 2 : placement === 'bottom' ? textHeight + gap : 0)
  }
  let lx = native ? 0 : (w - labelWidth) / 2,
    ly = native ? h + 4 : textTop + textHeight + 5
  let extraWidth = 0,
    extraHeight = 0
  for (const label of labels) {
    if (native && lx && lx + label.width > w) {
      lx = 0
      ly += 27
    }
    label.x = lx
    label.y = ly
    lx += label.width + 4
    if (native) {
      extraWidth = Math.max(extraWidth, lx - 4 - w)
      extraHeight = Math.max(extraHeight, ly + 23 - h)
    }
  }
  return {
    contentTop: top,
    contentX,
    contentW,
    textLeft,
    textTop,
    extraHeight,
    extraWidth,
    node,
    look,
    depth,
    group,
    side: 'right',
    x: 0,
    y: 0,
    w,
    h,
    lines,
    richLines: rich?.lines,
    noteLines,
    noteHeight,
    lineHeight,
    textHeight,
    textWidth,
    prefix,
    suffix,
    labels,
    icons,
    picture,
    innerH,
    numbering,
    taskInfo,
  }
}
export const x2 = (b: Box) => b.x + b.w
export const y2 = (b: Box) => b.y + b.h
export const cx = (b: Box) => b.x + b.w / 2
export const cy = (b: Box) => b.y + b.h / 2
export const center = (b: Box) => ({ x: cx(b), y: cy(b) })
export function union(boxes: Box[]): Box {
  if (!boxes.length) return { x: 0, y: 0, w: 0, h: 0 }
  let x = Infinity,
    y = Infinity,
    right = -Infinity,
    bottom = -Infinity
  for (const box of boxes) {
    x = Math.min(x, box.x)
    y = Math.min(y, box.y)
    right = Math.max(right, x2(box))
    bottom = Math.max(bottom, y2(box))
  }
  return { x, y, w: right - x, h: bottom - y }
}
export const inflate = (b: Box, pad: number): Box => ({
  x: b.x - pad,
  y: b.y - pad,
  w: b.w + pad * 2,
  h: b.h + pad * 2,
})
export const moved = <T extends Box>(b: T, dx: number, dy: number): T => ({ ...b, x: b.x + dx, y: b.y + dy })
export const intersects = (a: Box, b: Box) => x2(a) > b.x && a.x < x2(b) && y2(a) > b.y && a.y < y2(b)
export function anchor(b: Box, side: Side): Point {
  switch (side) {
    case 'left':
      return { x: b.x, y: cy(b) }
    case 'right':
      return { x: x2(b), y: cy(b) }
    case 'up':
      return { x: cx(b), y: b.y }
    case 'down':
      return { x: cx(b), y: y2(b) }
  }
}
export const opposite = { left: 'right', right: 'left', up: 'down', down: 'up' } as const
