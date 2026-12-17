import { type Point, type Relationship, type Sheet } from '../core/model'
import type { Scene } from './layout'
import { type Box, cx, cy, inflate, intersects } from './measure'

// Xmind expresses each handle as an angle relative to that end's chord
// and a length divided by the chord length. Convert only new gestures.
// An untouched imported handle must retain its original representation.
export function curveHandles(axis: [Point, Point], controls: Point[], origins: [Point, Point]) {
  const length = Math.hypot(axis[1].x - axis[0].x, axis[1].y - axis[0].y)
  function handle(i: number) {
    const c = controls[i]
    if (length < 1) return { x: c.x - origins[i].x, y: c.y - origins[i].y }
    const a = axis[i],
      b = axis[1 - i]
    const x = c.x - a.x,
      y = c.y - a.y
    return {
      angle: Math.atan2((b.x - a.x) * y - (b.y - a.y) * x, (b.x - a.x) * x + (b.y - a.y) * y),
      amount: Math.hypot(x, y) / length,
    }
  }
  return { 0: handle(0), 1: handle(1) }
}

export type Routing = Map<string, NonNullable<Relationship['controlPoints']>>
function samples(a: Point, b: Point, c: Point, d: Point) {
  return Array.from({ length: 39 }, (_, i) => {
    const t = (i + 1) / 40,
      q = 1 - t
    return {
      x: q * q * q * a.x + 3 * q * q * t * b.x + 3 * q * t * t * c.x + t * t * t * d.x,
      y: q * q * q * a.y + 3 * q * q * t * b.y + 3 * q * t * t * c.y + t * t * t * d.y,
    }
  })
}
function hit(box: Box, point: Point) {
  return point.x >= box.x && point.y >= box.y && point.x <= box.x + box.w && point.y <= box.y + box.h
}
// When a newly inserted picture sits between unrelated endpoints, Xmind's
// default bend can run across it. Offer a separate, opt-in path for those
// auto curves only. Never replace user-defined points or straight lines.
export function pathsAround(scene: Scene, topicId: string) {
  const node = scene.lookup.get(topicId)
  const changes: Routing = new Map()
  if (!node || !node.picture || scene.relations.length * scene.nodes.length > 200000) return changes
  const box = inflate(node, 8)
  for (const r of scene.relations) {
    const rel = r.relationship
    if (
      rel.end1Id === topicId ||
      rel.end2Id === topicId ||
      Object.keys(rel.controlPoints ?? {}).length ||
      !r.path.includes(' C')
    )
      continue
    const [a, b] = r.axis
    const distance = Math.hypot(b.x - a.x, b.y - a.y)
    if (distance < 8 || hit(box, a) || hit(box, b) || !samples(a, a, b, b).some((p) => hit(box, p))) continue
    const horizontal = Math.abs(b.x - a.x) > Math.abs(b.y - a.y)
    const center = horizontal ? cy(box) : cx(box)
    const middle = horizontal ? (a.y + b.y) / 2 : (a.x + b.x) / 2
    const span = horizontal ? box.h : box.w
    const others = scene.nodes
      .filter((n) => ![topicId, rel.end1Id, rel.end2Id].includes(n.node.id))
      .map((n) => inflate(n, 6))
    const candidates: { penalty: number; controls: Point[] }[] = []
    for (const sign of [-1, 1])
      for (const scale of [1, 1.25, 1.6, 2.1]) {
        const bend = Math.max(80, span / 2 + sign * (center - middle) + 35) * 2.25 * scale
        if (bend > distance * 3) continue
        const controls = [a, b].map((p) => ({
          x: p.x + (horizontal ? 0 : sign * bend),
          y: p.y + (horizontal ? sign * bend : 0),
        }))
        const curve = samples(a, controls[0], controls[1], b)
        if (curve.some((p) => hit(box, p)) || hit(inflate(box, 20), curve[19])) continue
        const overlaps = others.filter((other) => curve.some((p) => hit(other, p))).length
        candidates.push({ penalty: bend + overlaps * 5000 + (horizontal && sign > 0 ? 12 : 0), controls })
      }
    const winner = candidates.sort((a, b) => a.penalty - b.penalty)[0]
    if (winner && winner.penalty < 5000) changes.set(rel.id, curveHandles(r.axis, winner.controls, r.origins))
  }
  return changes
}

export function setRoutes(sheet: Sheet, routes: Routing) {
  for (const rel of sheet.relationships ?? []) {
    const handles = routes.get(rel.id)
    if (handles && !Object.keys(rel.controlPoints ?? {}).length) rel.controlPoints = handles
  }
}

// Xmind uses a side bend even for vertically aligned siblings. When a
// merge adds children there, its default curve may cross the new labels.
// Consider only relationships affected by a requested structural edit.
export function pathsAfterChanges(scene: Scene, touched: ReadonlySet<string>) {
  const routes: Routing = new Map()
  if (scene.relations.length * scene.nodes.length > 150000) return routes
  const parent = new Map<string, string>()
  for (const { node } of scene.nodes)
    for (const child of node.children?.attached ?? []) parent.set(child.id, node.id)
  for (const r of scene.relations) {
    const { end1Id, end2Id, controlPoints } = r.relationship
    if (!touched.has(end1Id) && !touched.has(end2Id)) continue
    if (
      Object.keys(controlPoints ?? {}).length ||
      !r.path.includes(' C') ||
      (r.style.shape && !['curve', 'curved'].includes(r.style.shape)) ||
      !r.style.width
    )
      continue
    const first = scene.lookup.get(end1Id)
    const last = scene.lookup.get(end2Id)
    if (!first || !last || !parent.has(end1Id) || parent.get(end1Id) !== parent.get(end2Id)) continue
    const [a, b] = r.axis
    const dx = b.x - a.x,
      dy = b.y - a.y
    const length = Math.hypot(dx, dy)
    if (length < 16 || length > 1800) continue
    const vertical = Math.abs(dx) < Math.abs(dy)
    const across = vertical ? cx : cy
    const size = vertical ? Math.max(first.w, last.w) : Math.max(first.h, last.h)
    const sides = new Set<number>()
    for (const endpoint of [first, last])
      for (const child of endpoint.node.children?.attached ?? []) {
        const view = scene.lookup.get(child.id)
        if (!view) continue
        const delta = across(view) - across(endpoint)
        if (Math.abs(delta) > size / 2) sides.add(Math.sign(delta))
      }
    // A bidirectional cluster has no obvious clear side.
    if (sides.size !== 1) continue
    const sign = sides.has(1) ? -1 : 1
    const obstacles = scene.nodes.filter((n) => n !== first && n !== last).map((n) => inflate(n, 6))
    const reach = size / 2 + (vertical ? r.label.w : r.label.h) / 2 + 19
    for (const ratio of [1, 0.85, 1.22, 1.5, 0.7]) {
      const bend = (sign * reach * ratio) / 0.75
      if (Math.abs(bend) > length * 3) continue
      const controls = [a, b].map((p, i) => ({
        x: p.x + (vertical ? bend : (i ? -1 : 1) * dx * 0.12),
        y: p.y + (vertical ? (i ? -1 : 1) * dy * 0.12 : bend),
      }))
      const curve = samples(a, controls[0], controls[1], b)
      const mid = curve[19]
      const label = { x: mid.x - r.label.w / 2, y: mid.y - r.label.h / 2, w: r.label.w, h: r.label.h }
      if ([first, last].some((box) => intersects(inflate(box, 4), label))) continue
      if (obstacles.some((box) => intersects(box, label) || curve.some((p) => hit(box, p)))) continue
      routes.set(r.relationship.id, curveHandles(r.axis, controls, r.origins))
      break
    }
  }
  return routes
}
