import type { Point } from '../core/model'
import { dark, mix } from '../core/design'
import type { Part, Frame, Stroke } from './layout'
import { anchor, cx, cy, x2, moved, type Side, type TopicBox } from './measure'

export type LayoutRole =
  | { type: 'axis'; sign: 1 | -1 }
  | { type: 'rib'; sign: 1 | -1; dir: 1 | -1 }
  | { type: 'table'; widths: number[]; level: number }
  | { type: 'matrix-entry'; column: boolean; header: number }

const height = (r: TopicBox) => r.h + r.extraHeight
const width = (r: TopicBox) => r.w + r.extraWidth
const cellColor = (r: TopicBox, bg: string) => (r.look.fill === 'none' ? mix(bg, r.look.line, 0.075) : r.look.fill)
function header(part: Part, bg: string, w: number, h: number, fill?: string) {
  const node = part.root
  const color = fill || cellColor(node, bg)
  part.frames.push({ x: -w / 2, y: -h / 2, w, h, cell: true, square: true, color: 'none', fill: color })
  // The full rectangular cell carries the style, the topic and its controls
  // keep their own bounds, aligned on the centre of the cell.
  node.look.fill = 'none'
  node.look.stroke = 0
  node.look.shape = 'plain'
  if (dark(color) === dark(node.look.text) && !node.look.properties['fo:color'])
    node.look.text = dark(color) ? '#ffffff' : '#263653'
}
function stack(kids: Part[], gap: number) {
  return kids.reduce((n, k) => n + k.bounds.h, 0) + Math.max(0, kids.length - 1) * gap
}
export function treeTable(part: Part, kids: Part[], bg: string, role: Extract<LayoutRole, { type: 'table' }>) {
  const node = part.root
  const w = Math.max(role.widths[role.level] ?? 0, width(node) + 20)
  const h = Math.max(height(node) + 16, stack(kids, 0))
  header(part, bg, w, h)
  let y = -stack(kids, 0) / 2
  for (const kid of kids) {
    kid.offset = { x: w / 2 - kid.bounds.x, y: y - kid.bounds.y }
    y += kid.bounds.h
  }
}
export function matrixEntry(
  part: Part,
  kids: Part[],
  bg: string,
  role: Extract<LayoutRole, { type: 'matrix-entry' }>,
) {
  const node = part.root
  const h = stack(kids, 6)
  if (role.column) {
    const totalWidth = Math.max(width(node) + 12, ...kids.map((c) => c.bounds.w + 18))
    const barH = Math.max(height(node) + 10, role.header)
    header(part, bg, totalWidth, barH)
    let y = barH / 2 + 7
    for (const kid of kids) {
      kid.offset = { x: -totalWidth / 2 + 9 - kid.bounds.x, y: y - kid.bounds.y }
      y += kid.bounds.h + 6
    }
  } else {
    const barW = Math.max(width(node) + 16, role.header)
    const totalHeight = Math.max(height(node) + 16, h + 14)
    header(part, bg, barW, totalHeight)
    let y = -h / 2
    for (const kid of kids) {
      kid.offset = { x: barW / 2 + 8 - kid.bounds.x, y: y - kid.bounds.y }
      y += kid.bounds.h + 6
    }
  }
}
export function matrix(part: Part, kids: Part[], bg: string, column: boolean) {
  const node = part.root
  const head = cellColor(node, bg)
  const gap = Math.max(26, Math.round(node.look.size * 1.5))
  const barH = height(node) + 12
  const body = column
    ? kids.reduce((n, c) => n + c.bounds.w, 0) + gap
    : Math.max(0, ...kids.map((k) => k.bounds.w)) + 8
  const w = Math.max(width(node) + 18, body)
  header(part, bg, w, barH)
  const strip: Frame = { x: -w / 2, y: barH / 2, w, h: gap, cell: true, square: true, fill: head, color: 'none' }
  if (column) {
    strip.w = gap
    strip.h = Math.max(1, ...kids.map((c) => c.bounds.h)) + 4
    let x = -body / 2 + gap
    for (const kid of kids) {
      kid.offset = { x: x - kid.bounds.x, y: barH / 2 - kid.bounds.y }
      x += kid.bounds.w
    }
  } else {
    let y = barH / 2 + gap
    for (const kid of kids) {
      kid.offset = { x: -w / 2 - kid.bounds.x, y: y - kid.bounds.y }
      y += kid.bounds.h
    }
  }
  part.frames.push(strip)
}
export function grid(part: Part, kids: Part[], bg: string, cols: number, scale: number) {
  const node = part.root
  const pad = Math.max(8, 16 * scale)
  const widths = new Array<number>(cols).fill(0)
  for (const [i, kid] of kids.entries()) widths[i % cols] = Math.max(widths[i % cols], kid.bounds.w + pad * 2)
  const total = widths.reduce((a, b) => a + b, 0)
  const border = node.look.fill === 'none' ? node.look.line : node.look.fill
  let y = node.h / 2 + node.extraHeight + 16 * scale
  for (let i = 0; i < kids.length; i += cols) {
    const row = kids.slice(i, i + cols)
    const h = Math.max(...row.map((c) => c.bounds.h)) + pad * 2
    let x = -total / 2
    for (const [j, kid] of row.entries()) {
      kid.offset = { x: x + widths[j] / 2 - cx(kid.bounds), y: y + h / 2 - cy(kid.bounds) }
      part.frames.push({ x, y, w: widths[j], h, color: border, fill: bg, cell: true, square: true })
      x += widths[j]
    }
    y += h
  }
}
function line(part: Part, from: Point, to: Point, side: Side, owner: TopicBox, kind: Stroke['kind'] = 'straight') {
  part.edges.push({
    from,
    to,
    side,
    kind,
    line: owner.look.line,
    width: owner.look.weight,
    dash: owner.look.dash,
    native: owner.look.native,
  })
}
// Main topics stay on the timeline. Each topic grows an alternating, compact
// tree above or below the horizontal axis.
export function axisBranch(part: Part, kids: Part[], sign: number, scale: number) {
  const root = part.root
  const gap = Math.max(6, 8 * scale)
  let y =
    sign * (root.h / 2 + 26 * scale + (sign === 1 ? root.extraHeight : 0)) - (sign === 1 ? 0 : stack(kids, gap))
  for (const kid of kids) {
    kid.offset = { x: Math.max(22, 26 * scale) - kid.bounds.x, y: y - kid.bounds.y }
    y += kid.bounds.h + gap
    const b = moved(kid.root, kid.offset.x, kid.offset.y)
    line(
      part,
      anchor(root, sign === 1 ? 'down' : 'up'),
      anchor(b, 'left'),
      'right',
      root.look.native ? root : kid.root,
      'tree',
    )
  }
}
export function timeline(part: Part, kids: Part[], scale: number) {
  const root = part.root
  let x = root.w / 2 + root.extraWidth
  let tip = anchor(root, 'right')
  for (const kid of kids) {
    const gap = Math.max(40, 80 * scale)
    const at = Math.max(x + 14 - kid.bounds.x, tip.x + gap + kid.root.w / 2)
    kid.offset = { x: at, y: 0 }
    const next = moved(kid.root, at, 0)
    line(part, tip, anchor(next, 'left'), 'right', root)
    x = at + x2(kid.bounds)
    tip = anchor(next, 'right')
  }
}

// A fishbone is formed from alternating sloped ribs. Children of a main
// cause connect to their own point on the rib, rather than to its heading.
export function rib(part: Part, kids: Part[], sign: number, dir: number, scale: number) {
  const root = part.root
  const gap = Math.max(6, 9 * scale)
  const head = root.h / 2 + (sign < 0 ? root.extraHeight : 0)
  const extent = head + Math.max(88 * scale, stack(kids, gap) + 54 * scale)
  const origin = { x: 0, y: -sign * head }
  const end = { x: -dir * (extent - head) * 0.57, y: -sign * extent }
  part.joint = end
  line(part, origin, end, sign > 0 ? 'up' : 'down', root)
  let y = (-sign * (head + extent)) / 2 - stack(kids, gap) / 2
  for (const kid of kids) {
    const middle = y - kid.bounds.y
    const x = -dir * (Math.abs(middle) - head) * 0.57
    kid.offset = { x: x + dir * (26 * scale) - (dir > 0 ? kid.bounds.x : x2(kid.bounds)), y: middle }
    y += kid.bounds.h + gap
    const b = moved(kid.root, kid.offset.x, kid.offset.y)
    line(
      part,
      { x, y: middle },
      anchor(b, dir > 0 ? 'left' : 'right'),
      dir > 0 ? 'right' : 'left',
      root.look.native ? root : kid.root,
    )
  }
}
export function fishbone(part: Part, kids: Part[], dir: number, scale: number) {
  const root = part.root
  const base = root.w / 2 + Math.max(34, 40 * scale)
  let tip = base
  const lanes = [base, base]
  for (const [index, kid] of kids.entries()) {
    const sign = index % 2 ? 1 : -1
    const lane = index % 2
    const j = kid.joint ?? { x: 0, y: -sign * (kid.root.h / 2 + 90 * scale) }
    const min = dir === 1 ? -kid.bounds.x : x2(kid.bounds)
    const x = Math.max(lanes[lane] + min, tip - dir * j.x)
    kid.offset = { x: dir * x, y: -j.y }
    if (!kid.joint)
      line(
        part,
        { x: kid.offset.x + j.x, y: 0 },
        anchor(moved(kid.root, kid.offset.x, kid.offset.y), sign === 1 ? 'up' : 'down'),
        sign === 1 ? 'down' : 'up',
        kid.root,
      )
    lanes[lane] = x + (dir === 1 ? x2(kid.bounds) : -kid.bounds.x) + Math.max(22, 34 * scale)
    tip = x + dir * j.x + 36 * scale
  }
  const side = dir === 1 ? 'right' : 'left'
  line(part, anchor(root, side), { x: dir * Math.max(...lanes, tip), y: 0 }, side, root)
}
