import {
  type Connector,
  type ControlPoint,
  type Sheet,
  type Structure,
  type Topic,
  type Point,
  type Annotation,
  type Relationship,
  structureOf,
  clamp,
} from '../core/model'
import { topicNumbers, extension, TASK } from '../core/extensions'
import { decorationStyle, type DecorationStyle } from '../core/decoration'
import { rightNumber } from '../core/extensions'
import { designOf, topicStyle, lookFor, mix, dark, numeric } from '../core/design'
import { children, rangeOf } from '../core/tree'
import {
  type Box,
  type Side,
  type TopicBox,
  anchor,
  cx,
  cy,
  inflate,
  measureTopic,
  moved,
  opposite,
  textSize,
  union,
  x2,
  y2,
  intersects,
} from './measure'

import {
  type LayoutRole,
  treeTable,
  matrixEntry,
  matrix,
  grid,
  axisBranch,
  timeline,
  rib,
  fishbone,
} from './structured'
export interface Stroke {
  from: Point
  to: Point
  line: string
  width: number
  kind: Connector | 'brace' | 'tree' | 'spine' | 'summary' | 'callout'
  side: Side
  via?: Point[]
  dotted?: boolean
  dash?: string
  corner?: number
  native?: boolean
  shape?: string
  annotation?: Annotation
}
export interface Frame extends Box {
  annotation?: Annotation
  color: string
  fill: string
  header?: string
  headerH?: number
  headerW?: number
  style?: DecorationStyle
  cell?: boolean
  square?: boolean
}
export interface Part {
  joint?: Point
  root: TopicBox
  bounds: Box
  offset: Point
  subs: Part[]
  frames: Frame[]
  edges: Stroke[]
}
export interface RelationView {
  relationship: Relationship
  style: DecorationStyle
  origins: [Point, Point]
  axis: [Point, Point]
  startAngle: number
  path: string
  label: Box
  color: string
  anchor: Point
  angle: number
  start: Point
  controls: [Point, Point]
  bounds: Box
}
export interface Scene {
  nodes: TopicBox[]
  edges: Stroke[]
  frames: Frame[]
  relations: RelationView[]
  bounds: Box
  lookup: Map<string, TopicBox>
  background: string
}
const zero = () => ({ x: 0, y: 0 })
const place = (part: Part, x: number, y: number) => {
  part.offset = { x, y }
}
const world = (part: Part) => moved(part.bounds, part.offset.x, part.offset.y)
const rootAt = (part: Part) => moved(part.root, part.offset.x, part.offset.y)
const offset = (p: Point, x: number, y: number) => ({ x: p.x + x, y: p.y + y })
const isHorizontal = (side: Side) => side === 'left' || side === 'right'
const sideSign = (side: Side) => (side === 'left' || side === 'up' ? -1 : 1)
const simple = (n: number) => Math.round(n * 10) / 10
const pt = (p: Point) => simple(p.x) + ' ' + simple(p.y)
function getBound(p: Part) {
  return union([
    { ...p.root, h: p.root.h + p.root.extraHeight, w: p.root.w + p.root.extraWidth },
    ...p.subs.map(world),
    ...p.frames,
    ...p.edges.flatMap((e) => [e.from, e.to, ...(e.via ?? [])].map((v) => ({ ...v, w: 1, h: 1 }))),
  ])
}
function stroke(
  part: Part,
  child: Part,
  side: Side,
  kind: Stroke['kind'] = part.root.look.native ? part.root.look.branch : child.root.look.branch,
  start?: Point,
  via?: Point[],
) {
  const to = anchor(rootAt(child), opposite[side])
  const from = start ?? anchor(part.root, side)
  const { line, weight } = child.root.look
  const base = part.root.look
  const native = base.native
  if (native && isHorizontal(side)) {
    if (['line', 'doubleLine'].includes(child.root.look.shape)) to.y += child.root.h / 2
    if (!start && ['line', 'doubleLine'].includes(base.shape)) from.y += part.root.h / 2
    else if (!start && kind === 'curve' && base.fill !== 'none' && part.root.depth === 0) {
      from.x -= sideSign(side) * Math.min(part.root.w * 0.28, Math.abs(to.y - from.y) * 0.42)
    }
  }
  const outgoing = native ? base : child.root.look
  const width = kind === 'callout' ? 1.5 : native ? base.weight : weight
  part.edges.push({
    from,
    to,
    side,
    kind,
    line,
    width,
    via,
    native,
    dash: outgoing.dash,
    corner: numeric(outgoing.properties['line-corner'], native ? 8 : 10, 0, 100),
  })
}
export function layout(sheet: Sheet, focus?: Topic): Scene {
  const d = designOf(sheet),
    theme = d.colors
  const numbering = topicNumbers(sheet.rootTopic)
  const gapScale = d.spacing * (d.compact ? 0.65 : 1)
  const leafGap = Math.round(13 * gapScale)
  const levelGap = Math.round(47 * (0.38 + 0.62 * gapScale))
  const mainGap = Math.round(88 * (0.3 + 0.7 * gapScale))
  const topGap = Math.round(48 * gapScale)
  const framePad = 13
  function arrange(
    node: Topic,
    depth: number,
    main: number,
    inherited: string | undefined,
    side: Side,
    group: TopicBox['group'],
    mode: Structure,
    number = '',
    role?: LayoutRole,
  ): Part {
    const look = lookFor(node, d, depth, main, inherited, group)
    if (group === 'detached' || group === 'summary' || group === 'callout') {
      const properties = topicStyle(node, d, depth, group)
      if (!properties['svg:fill']) look.fill = mix(theme.background, look.line, 0.12)
      if (!properties['shape-class']) look.shape = 'round'
      if (!properties['fo:color'] && look.fill !== 'none') {
        look.text = dark(look.fill) ? '#FFFFFF' : mix(look.line, '#122439', 0.64)
      }
      if (group === 'callout') {
        if (!properties['fo:font-size']) look.size = 14
        if (!properties['fo:font-weight']) {
          look.bold = false
          look.fontWeight = 400
        }
      }
    }
    const root = measureTopic(node, look, d, depth, group, number)
    root.x = -root.w / 2
    root.y = -root.h / 2
    root.side = side
    const part: Part = { root, bounds: root, subs: [], offset: zero(), edges: [], frames: [] }
    const list = node.branch === 'folded' ? [] : children(node)
    const count = list.length
    const declared =
      node.structureClass && (depth === 0 || group === 'detached' || !node.structureClass.includes('.map.'))
    const raw = declared ? structureOf(node) : mode
    // Xmind grows logic and brace descendants away from the map centre.
    // Tree branches have their own independent left/right indentation.
    const outward = group === 'attached' && isHorizontal(side) && !role
    const modeKey =
      outward && ['right', 'left'].includes(raw)
        ? (side as 'left' | 'right')
        : outward && (raw === 'brace' || raw === 'braceLeft')
          ? side === 'left'
            ? 'braceLeft'
            : 'brace'
          : raw
    const kind =
      role?.type === 'table'
        ? 'table'
        : modeKey === 'treeLeft'
          ? 'tree'
          : modeKey === 'braceLeft'
            ? 'brace'
            : modeKey === 'fishRight'
              ? 'fish'
              : modeKey
    const free = sheet.topicPositioning === 'free' && ['mind', 'left', 'right', 'up', 'down'].includes(kind)
    function placeBranch(branch: Part, x: number, y: number) {
      const position = free ? branch.root.node.position : undefined
      place(branch, position?.x ?? x, position?.y ?? y)
    }
    // Current Xmind reads the legacy map.anticlockwise alias in the same
    // right-first ordering as map.clockwise. The file keeps its exact alias.
    const clockwise = d.native || !node.structureClass?.endsWith('anticlockwise')
    const vertical = kind === 'up' || kind === 'down'
    const flip = ['treeLeft', 'braceLeft', 'fishRight', 'left'].includes(modeKey)
    const column = kind === 'matrixColumn'
    const isMatrix = kind === 'matrix' || column
    let tableRole = role?.type === 'table' ? role : undefined
    let headerSize = 0
    if ((kind === 'table' && !tableRole) || isMatrix) {
      const widths = [root.w + root.extraWidth + 20]
      function measureColumns(topics: Topic[], level: number, parentLine: string, mainId: number) {
        for (const [index, topic] of topics.entries()) {
          const idx = depth + level === 1 ? index : mainId
          const style = lookFor(
            topic,
            d,
            depth + level,
            idx,
            depth + level === 1 && (!d.native || d.rainbow) ? undefined : parentLine,
            'attached',
          )
          const size = measureTopic(topic, style, d, depth + level, 'attached', numbering.get(topic.id))
          widths[level] = Math.max(widths[level] ?? 0, size.w + size.extraWidth + 20)
          if (isMatrix)
            headerSize = Math.max(
              headerSize,
              column ? size.h + size.extraHeight + 10 : size.w + size.extraWidth + 16,
            )
          else if (topic.branch !== 'folded') measureColumns(children(topic), level + 1, style.line, idx)
        }
      }
      measureColumns(list, 1, look.line, main)
      if (!isMatrix) tableRole = { type: 'table', widths, level: 0 }
    }
    const hasBox = !!node.boundaries?.length
    const style = look.properties
    const nativeLogic = d.native && !depth && (kind === 'left' || kind === 'right')
    const taskCards = nativeLogic && d.showTasks && list.some((n) => n.zt?.task && !!extension(n, TASK))
    const major = d.native ? (depth ? 26 : nativeLogic ? 100 : 50) * gapScale : depth ? levelGap : mainGap
    const minor = d.native
      ? (depth ? 6 : taskCards ? 36 : nativeLogic ? 64 : 35) * gapScale
      : depth
        ? leafGap
        : topGap
    const dx =
      numeric(style['spacing-major'] ?? sheet.style?.properties?.['spacing-major'], major, 1, 3000) +
      (hasBox ? framePad : 0)
    const dy =
      numeric(style['spacing-minor'] ?? sheet.style?.properties?.['spacing-minor'], minor, 1, 2000) +
      (hasBox ? framePad * 2 : 0)
    const make = (n: Topic, i: number, s: Side, subMode: Structure, role?: LayoutRole) =>
      arrange(
        n,
        depth + 1,
        depth ? main : i,
        depth || (d.native && !d.rainbow) ? look.line : undefined,
        s,
        'attached',
        subMode,
        numbering.get(n.id),
        role,
      )
    const storedSplit = rightNumber(node)
    let split = storedSplit ?? Math.ceil(count / 2)
    if (storedSplit == null && kind === 'mind' && count > 2 && d.balance) {
      const weights = list.map((n) => (n.branch === 'folded' ? 1 : Math.max(1, children(n).length)))
      const total = weights.reduce((a, b) => a + b, 0)
      let running = 0,
        best = Infinity
      for (let i = 0; i < count - 1; i++) {
        running += weights[i]
        if (Math.abs(total / 2 - running) <= best) {
          best = Math.abs(total / 2 - running)
          split = i + 1
        }
      }
    }
    if (kind === 'mind' && storedSplit == null) {
      for (const item of [...(node.boundaries ?? []), ...(node.summaries ?? [])]) {
        if (item.range === 'master') continue
        const [a, b] = rangeOf(item.range, count)
        if (a < split && b >= split) split = a > 0 && count - a < b + 1 ? a : b + 1
      }
    }
    const kids: Part[] = list.map((n, i) => {
      let s: Side = kind === 'left' || flip ? 'left' : 'right'
      let sub: Structure
      if (kind === 'mind') s = n.zt?.side ?? (i < split === clockwise ? 'right' : 'left')
      if (vertical) s = kind
      if (free && n.position)
        s = vertical ? (n.position.y < 0 ? 'up' : 'down') : n.position.x < 0 ? 'left' : 'right'
      if (kind === 'vertical') s = i % 2 ? 'left' : 'right'
      let subrole: LayoutRole | undefined
      if (role?.type === 'rib') s = role.dir === 1 ? 'right' : 'left'
      if (role?.type === 'axis' || role?.type === 'matrix-entry') s = 'right'
      sub = s
      if (!role && kind === 'timeline') {
        s = i % 2 ? 'down' : 'up'
        subrole = { type: 'axis', sign: i % 2 ? 1 : -1 }
        sub = 'right'
      } else if (!role && kind === 'fish') {
        s = i % 2 ? 'down' : 'up'
        subrole = { type: 'rib', sign: i % 2 ? 1 : -1, dir: flip ? -1 : 1 }
        sub = flip ? 'left' : 'right'
      } else if (!role && isMatrix) {
        s = column ? 'down' : 'right'
        sub = 'right'
        subrole = { type: 'matrix-entry', column, header: headerSize }
      } else if (tableRole) {
        s = 'right'
        sub = 'table'
        subrole = { ...tableRole, level: tableRole.level + 1 }
      } else if (kind === 'tree' || kind === 'brace') sub = modeKey
      else if (kind === 'grid') sub = 'right'
      else if (kind === 'vertical') sub = s === 'left' ? 'treeLeft' : 'tree'
      return make(n, i, s, sub, subrole)
    })
    part.subs.push(...kids)
    if (role?.type === 'axis') axisBranch(part, kids, role.sign, gapScale)
    else if (role?.type === 'rib') rib(part, kids, role.sign, role.dir, gapScale)
    else if (role?.type === 'matrix-entry') matrixEntry(part, kids, theme.background, role)
    else if (tableRole) treeTable(part, kids, theme.background, tableRole)
    else if (count && isMatrix) matrix(part, kids, theme.background, column)
    else if (count && kind === 'grid') grid(part, kids, theme.background, Math.ceil(Math.sqrt(count)), gapScale)
    else if (count && kind === 'timeline') timeline(part, kids, gapScale)
    else if (count && kind === 'fish') fishbone(part, kids, flip ? -1 : 1, gapScale)
    else if (count && (kind === 'mind' || kind === 'left' || kind === 'right' || kind === 'brace')) {
      for (const s of ['right', 'left'] as const) {
        const column = kids.filter((k) => k.root.side === s)
        if (kind === 'mind' && (s === 'left') === clockwise) column.reverse()
        if (!column.length) continue
        const dir = sideSign(s)
        const gap = depth || d.native ? dy : Math.max(dy, 32 * gapScale)
        const height = column.reduce((n, c) => n + c.bounds.h, 0) + gap * (column.length - 1)
        let y = -height / 2
        const branchX = dir * (root.w / 2 + (kind === 'brace' ? Math.max(dx, depth ? 50 : 64) : dx))
        for (const c of column) {
          const x = branchX - (dir === 1 ? c.bounds.x : x2(c.bounds))
          placeBranch(c, x, y - c.bounds.y)
          y += c.bounds.h + gap
          if (kind !== 'brace') stroke(part, c, s)
        }
        if (kind === 'brace') {
          const bracketX = branchX - dir * 15
          const start = world(column[0]).y + 3
          const end = y2(world(column[column.length - 1])) - 3
          part.edges.push({
            from: { x: bracketX, y: start },
            to: { x: bracketX, y: end },
            kind: 'brace',
            side: s,
            width: look.weight,
            line: look.line,
            dash: look.dash,
            corner: depth ? 8 : 12,
          })
        }
      }
    } else if (count && vertical) {
      const s = kind,
        sign = sideSign(s),
        gap = Math.max(20, dy * 0.8)
      const width = kids.reduce((a, b) => a + b.bounds.w, 0) + (count - 1) * gap
      let x = -width / 2
      for (const c of kids) {
        const y = sign * (root.h / 2 + dx * 0.82) - (sign === 1 ? c.bounds.y : y2(c.bounds))
        placeBranch(c, x - c.bounds.x, y)
        x += c.bounds.w + gap
        stroke(part, c, c.root.side, d.line === 'curve' ? 'rounded' : d.line)
      }
    } else if (count && kind === 'tree') {
      const s: Side = flip ? 'left' : 'right',
        dir = sideSign(s)
      const spine = d.native ? 0 : dir * (-root.w / 2 + Math.min(22, root.w / 2))
      let y = root.h / 2 + Math.max(15, 20 * gapScale)
      for (const c of kids) {
        const x = spine + dir * (depth ? 26 : 35) - (dir === 1 ? c.bounds.x : x2(c.bounds))
        place(c, x, y - c.bounds.y)
        y += c.bounds.h + Math.max(9, leafGap) + (hasBox ? 26 : 0)
        stroke(part, c, s, 'tree', { x: spine, y: root.h / 2 })
        if (d.native && depth === 0) part.edges.at(-1)!.corner = 35
      }
    } else if (count && kind === 'vertical') {
      const start = root.h / 2 + root.extraHeight + 50 * gapScale
      const lanes = { left: start, right: start }
      let y = start
      for (const c of kids) {
        const s = c.root.side as 'left' | 'right',
          dir = sideSign(s)
        y = Math.max(y, lanes[s])
        place(c, dir * dx - (dir > 0 ? c.bounds.x : x2(c.bounds)), y - c.bounds.y)
        lanes[s] = y + c.bounds.h + Math.max(20, leafGap)
        y += c.root.h + Math.max(8, leafGap)
        stroke(part, c, s, 'straight', { x: 0, y: cy(rootAt(c)) })
      }
      part.edges.unshift({
        kind: 'spine',
        from: anchor(root, 'down'),
        to: { x: 0, y: cy(rootAt(kids[count - 1])) },
        side: 'down',
        line: look.line,
        width: look.weight,
      })
    }

    function targets(a: Annotation) {
      const [start, end] = rangeOf(a.range, count)
      return kids.slice(start, end + 1)
    }
    for (const a of node.boundaries ?? []) {
      const master = a.range === 'master'
      const inside = targets(a)
      if (!master && !inside.length) continue
      const bounds = inflate(union([...(master ? [root] : []), ...inside.map(world)]), framePad)
      const drawing = decorationStyle(a, d, master ? look.line : inside[0].root.look.line)
      const headerH = a.title ? Math.ceil(drawing.fontSize * 1.35 + 7) : 0
      const headerW = a.title
        ? Math.ceil(textSize(a.title, drawing.fontSize, drawing.fontWeight, drawing.font, drawing.italic) + 20)
        : 0
      if (a.title) {
        bounds.y -= headerH
        bounds.h += headerH
        bounds.w = Math.max(bounds.w, headerW + 16)
      }
      part.frames.push({
        ...bounds,
        annotation: a,
        color: drawing.line,
        fill: drawing.fill,
        style: drawing,
        headerH,
        headerW,
        header: a.title,
      })
    }
    if (count)
      for (const a of node.summaries ?? []) {
        const inside = targets(a)
        const label = node.children?.summary?.find((t) => t.id === a.topicId)
        if (!label || !inside.length) continue
        const outer = inflate(union(inside.map(world)), hasBox ? 24 : 9)
        const s = inside[0].root.side === 'left' ? 'left' : 'right'
        const dir = sideSign(s)
        const x = s === 'left' ? outer.x : x2(outer)
        const drawing = decorationStyle(a, d, inside[0].root.look.line)
        const line = drawing.line
        const branch = arrange(label, depth + 1, main, line, s, 'summary', s)
        let left = x + dir * 35 - (s === 'left' ? x2(branch.bounds) : branch.bounds.x)
        place(branch, left, cy(outer))
        for (const other of part.subs) {
          if (intersects(world(branch), world(other))) {
            left = s === 'left' ? world(other).x - x2(branch.bounds) - 20 : x2(world(other)) - branch.bounds.x + 20
            place(branch, left, cy(outer))
          }
        }
        part.subs.push(branch)
        part.edges.push({
          from: { x, y: outer.y },
          to: { x, y: y2(outer) },
          side: s,
          width: drawing.width,
          line,
          dash: drawing.dash,
          shape: drawing.shape,
          native: drawing.native,
          kind: 'summary',
          annotation: a,
        })
        stroke(part, branch, s, 'straight', { x: x + dir * (drawing.shape === 'round' ? 16 : 18), y: cy(outer) })
        Object.assign(part.edges.at(-1)!, { line, width: drawing.width, dash: drawing.dash, annotation: a })
      }
    part.bounds = getBound(part)
    for (const c of node.children?.callout ?? []) {
      const callout = arrange(c, depth + 1, main, look.line, 'right', 'callout', 'right')
      const positioned = c.position && (c.position.x !== 0 || c.position.y !== 0)
      const x = positioned ? c.position!.x : d.native ? 0 : root.w * 0.45
      const y = positioned
        ? c.position!.y
        : d.native
          ? -root.h / 2 - 14 - y2(callout.bounds)
          : part.bounds.y - 24 - y2(callout.bounds)
      place(callout, x, y)
      part.subs.push(callout)
      stroke(part, callout, 'up', 'callout')
      part.bounds = getBound(part)
    }
    for (const c of node.children?.detached ?? []) {
      const floating = arrange(c, depth + 1, main, undefined, 'right', 'detached', 'right')
      place(floating, c.position?.x ?? x2(part.bounds) + 90, c.position?.y ?? 0)
      part.subs.push(floating)
      part.bounds = getBound(part)
    }
    return part
  }
  const tree = arrange(
    focus ?? sheet.rootTopic,
    0,
    0,
    undefined,
    'right',
    'root',
    focus && !focus.structureClass ? 'right' : 'mind',
  )
  const scene: Scene = {
    nodes: [],
    frames: [],
    edges: [],
    relations: [],
    bounds: tree.bounds,
    lookup: new Map(),
    background: theme.background,
  }
  function flatten(p: Part, x = 0, y = 0) {
    x += p.offset.x
    y += p.offset.y
    const n = moved(p.root, x, y)
    scene.nodes.push(n)
    scene.lookup.set(n.node.id, n)
    p.frames.forEach((f) => scene.frames.push(moved(f, x, y)))
    p.edges.forEach((e) =>
      scene.edges.push({
        ...e,
        from: offset(e.from, x, y),
        to: offset(e.to, x, y),
        via: e.via?.map((v) => offset(v, x, y)),
      }),
    )
    p.subs.forEach((child) => flatten(child, x, y))
  }
  flatten(tree)
  const extra: Box[] = []
  const endpoints = new Map<string, Box>(scene.lookup)
  scene.frames.forEach((f) => {
    if (f.annotation) endpoints.set(f.annotation.id, f)
  })
  scene.edges.forEach((e) => {
    if (e.kind === 'summary' && e.annotation) {
      const topic = e.annotation.topicId && scene.lookup.get(e.annotation.topicId)
      endpoints.set(e.annotation.id, topic || { x: e.from.x, y: e.from.y, w: 16, h: Math.abs(e.to.y - e.from.y) })
    }
  })
  for (const [i, r] of (sheet.relationships ?? []).entries()) {
    const a = endpoints.get(r.end1Id),
      b = endpoints.get(r.end2Id)
    if (!a || !b) continue
    const obstacles =
      scene.nodes.length * (sheet.relationships?.length ?? 0) < 400000
        ? scene.nodes.filter((n) => n !== a && n !== b)
        : []
    const relation = routeRelation(r, a, b, i, decorationStyle(r, d, d.native ? '#333333' : '#71819B'), [
      ...obstacles,
      ...scene.relations.slice(-20).map((x) => x.label),
    ])
    scene.relations.push(relation)
    extra.push(relation.label, relation.bounds)
  }
  scene.bounds = union([scene.bounds, ...extra])
  return scene
}
function cubic([a, b, c, d]: Point[], t: number): Point {
  const q = 1 - t
  return {
    x: q * q * q * a.x + 3 * q * q * t * b.x + 3 * q * t * t * c.x + t * t * t * d.x,
    y: q * q * q * a.y + 3 * q * q * t * b.y + 3 * q * t * t * c.y + t * t * t * d.y,
  }
}
function routeRelation(
  r: Relationship,
  a: Box,
  b: Box,
  index: number,
  style: DecorationStyle,
  obstacles: Box[],
): RelationView {
  const vertical = Math.abs(cx(a) - cx(b)) < Math.abs(cy(a) - cy(b))
  const toward: Side = vertical ? (cy(a) < cy(b) ? 'down' : 'up') : cx(a) < cx(b) ? 'right' : 'left'
  const outward: Side = vertical ? (cx(a) + cx(b) >= 0 ? 'right' : 'left') : cy(a) + cy(b) >= 0 ? 'down' : 'up'
  const gap = vertical ? Math.abs(cy(a) - cy(b)) - (a.h + b.h) / 2 : Math.abs(cx(a) - cx(b)) - (a.w + b.w) / 2
  const bend = clamp(Math.hypot(cx(a) - cx(b), cy(a) - cy(b)) * 0.32, 58, 160) + 10 * (index % 3)
  const w = r.title
    ? textSize(r.title, style.fontSize, style.fontWeight, style.font, style.italic) + (style.native ? 12 : 20)
    : 16
  const h = Math.ceil(style.fontSize * 1.38 + 8)
  const vector = (side: Side, k: number) =>
    isHorizontal(side) ? { x: k * sideSign(side), y: 0 } : { x: 0, y: k * sideSign(side) }
  const options: { p: Point[]; score: number }[] = []
  const candidate = (s1: Side, s2: Side, k: number, penalty: number) => {
    const first = anchor(a, s1),
      last = anchor(b, s2)
    const one = vector(s1, k),
      two = vector(s2, k)
    const p = [first, offset(first, one.x, one.y), offset(last, two.x, two.y), last]
    const mid = cubic(p, 0.5)
    const label = { x: mid.x - w / 2 - 5, y: mid.y - 18, w: w + 10, h: 36 }
    const samples = Array.from({ length: 13 }, (_, i) => cubic(p, (i + 1) / 14))
    let score = penalty
    for (const box of [a, b, ...obstacles]) {
      if (intersects(label, box)) score += 3000
      if (
        samples.some((hit) => hit.x > box.x - 1 && hit.y > box.y - 1 && hit.x < x2(box) + 1 && hit.y < y2(box) + 1)
      )
        score += 150
    }
    options.push({ p, score })
  }
  if (gap > (vertical ? 38 : w + 8)) candidate(toward, opposite[toward], gap * 0.35, 0)
  for (const scale of [1, 1.75, 2.7]) {
    candidate(outward, outward, bend * scale, scale * 6)
    candidate(opposite[outward], opposite[outward], bend * scale, scale * 6 + 2)
  }
  const [suggestedStart, first, second, suggestedEnd] = options.sort((a, b) => a.score - b.score)[0].p
  const direct =
    style.shape === 'straight' || style.shape === 'line' || style.properties['line-class']?.endsWith('.straight')
  function edge(box: Box, suggested: Point, cp?: Point) {
    if (!cp || Math.abs(cp.x) + Math.abs(cp.y) < 1) return suggested
    const f = Math.min(box.w / 2 / Math.abs(cp.x), box.h / 2 / Math.abs(cp.y))
    return { x: cx(box) + f * cp.x, y: cy(box) + f * cp.y }
  }
  const delta = { x: cx(b) - cx(a), y: cy(b) - cy(a) }
  const p0 = r.controlPoints?.[0],
    p1 = r.controlPoints?.[1]
  const start = edge(a, suggestedStart, direct || (p0 && 'angle' in p0) ? delta : p0)
  const end = edge(b, suggestedEnd, direct || (p1 && 'angle' in p1) ? { x: -delta.x, y: -delta.y } : p1)
  const origins: [Point, Point] = [
    { x: cx(a), y: cy(a) },
    { x: cx(b), y: cy(b) },
  ]
  function control(origin: Point, at: Point, other: Point, otherwise: Point, cp?: ControlPoint) {
    if (!cp) return otherwise
    if ('angle' in cp) {
      // Polar values describe an offset from the straight segment, in
      // radians and a fraction of its length. Both ends have their own axis.
      const x = other.x - at.x,
        y = other.y - at.y
      const cos = Math.cos(cp.angle),
        sin = Math.sin(cp.angle)
      return offset(
        at,
        clamp((x * cos - y * sin) * cp.amount, -50000, 50000),
        clamp((x * sin + y * cos) * cp.amount, -50000, 50000),
      )
    }
    return offset(origin, clamp(cp.x, -50000, 50000), clamp(cp.y, -50000, 50000))
  }
  const c1 = direct
      ? { x: start.x + (end.x - start.x) / 3, y: start.y + (end.y - start.y) / 3 }
      : control(origins[0], start, end, first, p0),
    c2 = direct
      ? { x: end.x - (end.x - start.x) / 3, y: end.y - (end.y - start.y) / 3 }
      : control(origins[1], end, start, second, p1)
  const points = [start, c1, c2, end]
  const mid = cubic(points, 0.5)
  const label = { x: mid.x - w / 2, y: mid.y - h / 2, w, h }
  const bounds = inflate(
    union(Array.from({ length: 33 }, (_, i) => ({ ...cubic(points, i / 32), w: 1, h: 1 }))),
    4,
  )
  return {
    relationship: r,
    style,
    origins,
    axis: [edge(a, suggestedStart, delta), edge(b, suggestedEnd, { x: -delta.x, y: -delta.y })],
    startAngle: (Math.atan2(start.y - c1.y, start.x - c1.x) * 180) / Math.PI,
    path: direct
      ? 'M' + pt(start) + ' L' + pt(end)
      : 'M' + pt(start) + ' C' + pt(c1) + ' ' + pt(c2) + ' ' + pt(end),
    label,
    start,
    controls: [c1, c2],
    bounds,
    color: style.line,
    anchor: end,
    angle: (Math.atan2(end.y - c2.y, end.x - c2.x) * 180) / Math.PI,
  }
}
export function strokePath(e: Stroke) {
  const { from: a, to: b, kind, side } = e
  const horizontal = isHorizontal(side)
  const dx = b.x - a.x,
    dy = b.y - a.y
  const start = 'M' + pt(a)
  if (kind === 'brace' || kind === 'summary') {
    const dir = sideSign(side) * (kind === 'brace' ? -1 : 1)
    const center = (a.y + b.y) / 2
    if (kind === 'summary') {
      const out = dir * 17
      if (e.shape === 'round')
        return (
          start +
          ' Q' +
          pt({ x: a.x + out, y: a.y }) +
          ' ' +
          pt({ x: a.x + out, y: center }) +
          ' Q' +
          pt({ x: b.x + out, y: b.y }) +
          ' ' +
          pt(b)
        )
      if (e.shape === 'square' || e.shape === 'rect' || e.shape === 'bracket')
        return start + ' h' + out + ' V' + b.y + ' h' + -out
      if (e.shape === 'angle') return start + ' L' + pt({ x: a.x + out, y: center }) + ' L' + pt(b)
      if (e.shape === 'line') return start + ' L' + pt(b)
    }
    const r = clamp(Math.abs(dy / 4), 3, e.corner ?? 10)
    const x = a.x + dir * 10,
      end = a.x + dir * 19
    return (
      start +
      ' Q' +
      x +
      ' ' +
      a.y +
      ' ' +
      x +
      ' ' +
      (a.y + r) +
      ' V' +
      (center - r) +
      ' Q' +
      x +
      ' ' +
      center +
      ' ' +
      end +
      ' ' +
      center +
      ' Q' +
      x +
      ' ' +
      center +
      ' ' +
      x +
      ' ' +
      (center + r) +
      ' V' +
      (b.y - r) +
      ' Q' +
      x +
      ' ' +
      b.y +
      ' ' +
      b.x +
      ' ' +
      b.y
    )
  }
  if (kind === 'tree') {
    const r = Math.min(Math.abs(dy), Math.abs(dx), e.corner ?? 8)
    return (
      start +
      ' V' +
      (b.y - r * Math.sign(dy)) +
      ' Q' +
      a.x +
      ' ' +
      b.y +
      ' ' +
      (a.x + r * Math.sign(dx)) +
      ' ' +
      b.y +
      ' H' +
      b.x
    )
  }
  if (kind === 'tapered') {
    const pad = e.width / 2
    const left = horizontal ? offset(a, 0, -pad) : offset(a, -pad, 0)
    const right = horizontal ? offset(a, 0, pad) : offset(a, pad, 0)
    const v = horizontal ? { x: a.x + dx * 0.4, y: b.y } : { x: b.x, y: a.y + dy * 0.4 }
    const u = (p: Point) => (horizontal ? offset(p, dx * 0.5, 0) : offset(p, 0, dy * 0.5))
    return (
      'M' +
      pt(left) +
      ' C' +
      pt(u(left)) +
      ' ' +
      pt(v) +
      ' ' +
      pt(b) +
      ' C' +
      pt(v) +
      ' ' +
      pt(u(right)) +
      ' ' +
      pt(right) +
      ' Z'
    )
  }
  if (kind === 'bight') {
    return (
      start + ' Q' + pt(horizontal ? { x: a.x + dx * 0.26, y: b.y } : { x: b.x, y: a.y + dy * 0.26 }) + ' ' + pt(b)
    )
  }
  if (kind === 'fold' || kind === 'roundedFold') {
    const k = kind === 'fold' ? 0 : 0.12
    const p = horizontal ? { x: a.x + dx * 0.64, y: b.y } : { x: b.x, y: a.y + dy * 0.64 }
    const lerp = (c: Point) => offset(p, (c.x - p.x) * k, (c.y - p.y) * k)
    return start + ' L' + pt(lerp(a)) + ' Q' + pt(p) + ' ' + pt(lerp(b)) + ' L' + pt(b)
  }
  if (kind === 'straight' || kind === 'spine' || Math.abs(dx) < 0.5 || Math.abs(dy) < 0.5)
    return start + ' L' + pt(b)
  if (kind === 'curve' || kind === 'callout') {
    if (kind === 'curve' && e.native) {
      const first = horizontal ? { x: a.x + dx * 0.48, y: a.y } : { x: a.x, y: a.y + dy * 0.48 }
      const last = horizontal ? { x: a.x + dx * 0.15, y: b.y } : { x: b.x, y: a.y + dy * 0.15 }
      return start + ' C' + pt(first) + ' ' + pt(last) + ' ' + pt(b)
    }
    const u = horizontal ? { x: a.x + dx * 0.53, y: a.y } : { x: a.x, y: a.y + dy * 0.53 }
    const v = horizontal ? { x: a.x + dx * 0.4, y: b.y } : { x: b.x, y: a.y + dy * 0.4 }
    return start + ' C' + pt(u) + ' ' + pt(v) + ' ' + pt(b)
  }
  const x = (a.x + b.x) / 2,
    y = (a.y + b.y) / 2
  const r = kind === 'elbow' ? 0 : Math.min(e.corner ?? 10, Math.abs(dx) / 2, Math.abs(dy) / 2)
  const rx = r * Math.sign(dx),
    ry = r * Math.sign(dy)
  return horizontal
    ? start +
        ' H' +
        (x - rx) +
        ' Q' +
        x +
        ' ' +
        a.y +
        ' ' +
        x +
        ' ' +
        (a.y + ry) +
        ' V' +
        (b.y - ry) +
        ' Q' +
        x +
        ' ' +
        b.y +
        ' ' +
        (x + rx) +
        ' ' +
        b.y +
        ' H' +
        b.x
    : start +
        ' V' +
        (y - ry) +
        ' Q' +
        a.x +
        ' ' +
        y +
        ' ' +
        (a.x + rx) +
        ' ' +
        y +
        ' H' +
        (b.x - rx) +
        ' Q' +
        b.x +
        ' ' +
        y +
        ' ' +
        b.x +
        ' ' +
        (y + ry) +
        ' V' +
        b.y
}
