import type { Point } from './model'
export const page = { w: 1440, h: 860 }
export type MarkKind = 'pen' | 'box' | 'oval' | 'arrow' | 'line' | 'text'
export type SketchTool = MarkKind | 'move' | 'erase'
export type Mark = { kind: MarkKind; color: string; size: number; points: Point[]; text?: string }
export type SketchHistory = { now: Mark[]; undo: Mark[][]; redo: Mark[][] }
export const startSketch = (initial: Mark[] = []): SketchHistory => ({ now: initial, undo: [], redo: [] })
export function sketchEdit(history: SketchHistory, change: Mark[] | 'undo' | 'redo'): SketchHistory {
  const { undo, now, redo } = history
  if (change === 'undo')
    return undo.length ? { undo: undo.slice(0, -1), now: undo[undo.length - 1], redo: [now, ...redo] } : history
  if (change === 'redo') return redo.length ? { undo: [...undo, now], now: redo[0], redo: redo.slice(1) } : history
  return change === now ? history : { undo: [...undo.slice(-79), now], now: change, redo: [] }
}
const distance = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y)
function segment(p: Point, a: Point, b: Point) {
  const x = b.x - a.x,
    y = b.y - a.y
  if (!x && !y) return distance(p, a)
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.y - a.y) * y) / (x * x + y * y)))
  return distance(p, { x: a.x + x * t, y: a.y + y * t })
}
export function markBox(v: Mark) {
  const p = v.points[0]
  if (v.kind === 'text') {
    const em = [...(v.text || '')].reduce((w, c) => w + (/[\u0000-\u00ff]/.test(c) ? 0.6 : 1), 0)
    return { x: p.x, y: p.y, w: Math.max(10, em * v.size), h: v.size * 1.24 }
  }
  let left = p.x,
    top = p.y,
    right = p.x,
    bottom = p.y
  for (const q of v.points) {
    left = Math.min(left, q.x)
    right = Math.max(right, q.x)
    top = Math.min(top, q.y)
    bottom = Math.max(bottom, q.y)
  }
  return { x: left, y: top, w: right - left, h: bottom - top }
}
export function hitMark(items: Mark[], p: Point) {
  for (let i = items.length - 1; i >= 0; i--) {
    const v = items[i],
      { x, y, w, h } = markBox(v)
    const r = 9 + (v.kind === 'text' ? 0 : v.size / 2)
    if (p.x < x - r || p.y < y - r || p.x > x + w + r || p.y > y + h + r) continue
    if (v.kind === 'text') return i
    if (v.kind === 'box') {
      if (Math.min(Math.abs(p.x - x), Math.abs(p.x - x - w), Math.abs(p.y - y), Math.abs(p.y - y - h)) < r)
        return i
    } else if (v.kind === 'oval') {
      const radius = Math.hypot((p.x - x - w / 2) / Math.max(1, w / 2), (p.y - y - h / 2) / Math.max(1, h / 2))
      if (Math.abs(radius - 1) * Math.max(1, Math.min(w, h) / 2) < r) return i
    } else if (v.points.some((q, j) => segment(p, q, v.points[j - 1] ?? q) < r)) return i
  }
  return -1
}
export function shifted(mark: Mark, delta: Point): Mark {
  const { x, y, w, h } = markBox(mark)
  const dx = Math.max(-x, Math.min(page.w - x - w, delta.x))
  const dy = Math.max(-y, Math.min(page.h - y - h, delta.y))
  return { ...mark, points: mark.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) }
}
export function renderMarks(ctx: CanvasRenderingContext2D, items: Mark[], active = -1) {
  ctx.clearRect(0, 0, page.w, page.h)
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, page.w, page.h)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  for (const [i, mark] of items.entries()) {
    const { kind, points, color, size } = mark
    const a = points[0],
      b = points[points.length - 1]
    const { x, y, w, h } = markBox(mark)
    if (i === active) {
      ctx.save()
      ctx.strokeStyle = '#4372f4'
      ctx.lineWidth = 1.8
      ctx.setLineDash([6, 6])
      ctx.strokeRect(x - 8, y - 8, w + 16, h + 16)
      ctx.restore()
    }
    ctx.fillStyle = ctx.strokeStyle = color
    ctx.lineWidth = size
    if (kind === 'text') {
      ctx.font = '500 ' + size + 'px system-ui, "PingFang SC", sans-serif'
      ctx.textBaseline = 'middle'
      ctx.fillText(mark.text ?? '', a.x, a.y + size * 0.62, page.w - a.x)
      continue
    }
    ctx.beginPath()
    if (kind === 'box') {
      const radius = Math.max(0, Math.min(16, w / 4, h / 4))
      if (ctx.roundRect) ctx.roundRect(x, y, w, h, radius)
      else ctx.rect(x, y, w, h)
    } else if (kind === 'oval') ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
    else if (points.length === 1) {
      ctx.arc(a.x, a.y, size / 2, 0, Math.PI * 2)
      ctx.fill()
      continue
    } else {
      ctx.moveTo(a.x, a.y)
      for (let j = 1; j < points.length - 1; j++) {
        const prev = points[j],
          next = points[j + 1]
        ctx.quadraticCurveTo(prev.x, prev.y, (prev.x + next.x) / 2, (prev.y + next.y) / 2)
      }
      ctx.lineTo(b.x, b.y)
      if (kind === 'arrow') {
        const len = Math.min(16 + size * 1.4, distance(a, b) * 0.4)
        const theta = Math.atan2(b.y - a.y, b.x - a.x)
        for (const angle of [theta - 0.54, theta + 0.54]) {
          ctx.moveTo(b.x, b.y)
          ctx.lineTo(b.x - len * Math.cos(angle), b.y - len * Math.sin(angle))
        }
      }
    }
    ctx.stroke()
  }
}
