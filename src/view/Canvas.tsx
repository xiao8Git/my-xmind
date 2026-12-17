import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { Maximize2, X, LocateFixed } from 'lucide-react'
import { editor as e, getSheet, useSession, lookup } from '../core/editor'
import { matching, hasFilter } from '../core/filter'
import { clamp, freeLayoutFor, type Point } from '../core/model'
import { dark, designOf } from '../core/design'
import { pathTo, topSelected } from '../core/tree'
import { curveHandles } from './relations'
import { type Scene, layout } from './layout'
import { type TopicBox, center, cx, cy, inflate, intersects, x2, y2 } from './measure'
import { Drawing, type Peer } from './Drawing'
import { InlineEdit } from './InlineEdit'
import { Button } from '../ui/common'

interface Camera extends Point {
  k: number
}
interface Gesture {
  start: Point
  current: Point
  camera: Camera
  tid?: string
  kind: 'pan' | 'move' | 'box' | 'zoom' | 'route'
  route?: {
    key: string
    which: string
    initial: Point[]
    points: Point[]
    axis: [Point, Point]
    origins: [Point, Point]
  }
  drag?: boolean
  ids?: string[]
  dest?: string
  how?: 'before' | 'after' | 'child'
  pinch?: { distance: number; at: Point }
}
const world = (point: Point, c: Camera) => ({ x: (point.x - c.x) / c.k, y: (point.y - c.y) / c.k })
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const boxOf = (a: Point, b: Point) => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  w: Math.abs(a.x - b.x),
  h: Math.abs(a.y - b.y),
})
function zoomAt(c: Camera, p: Point, k: number) {
  k = clamp(k, 0.025, 5)
  const at = world(p, c)
  return { x: p.x - at.x * k, y: p.y - at.y * k, k }
}
function target(el: EventTarget | null, attr: string) {
  return (el as Element | null)?.closest?.('[' + attr + ']')?.getAttribute(attr) ?? undefined
}
export function Canvas({
  scene: external,
  peers = [],
  activateLink,
  onCursor,
  mini = false,
}: {
  scene?: Scene
  peers?: Peer[]
  activateLink: (node: TopicBox['node']) => void
  onCursor?: (p: Point) => void
  mini?: boolean
}) {
  const s = useSession(),
    sheet = getSheet(s)
  const selected = useMemo(() => new Set(s.ids), [s.ids])
  const index = lookup(sheet.rootTopic)
  const free = sheet.topicPositioning === 'free' && freeLayoutFor(sheet.rootTopic)
  const focused = s.focus ? index.get(s.focus)?.node : undefined
  const [gesture, drawGesture] = useState<Gesture>()
  const routing = gesture?.route
  const scene = useMemo(() => {
    if (external) return external
    if (!routing) return layout(sheet, focused)
    const relationships = sheet.relationships?.map((r) =>
      r.id === routing.key
        ? {
            ...r,
            controlPoints: { ...r.controlPoints, ...curveHandles(routing.axis, routing.points, routing.origins) },
          }
        : r,
    )
    return layout({ ...sheet, relationships }, focused)
  }, [sheet, focused, external, routing])
  const design = designOf(sheet)
  const surface = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [cam, drawCam] = useState<Camera>({ x: 0, y: 0, k: 1 })
  const motion = useRef<Gesture | undefined>(undefined)
  const pointers = useRef(new Map<number, Point>())
  const camera = useRef(cam)
  const hold = useRef(false)
  const [grab, setGrab] = useState(false)
  const stamp = useRef(0)
  const frame = useRef<number>(0)
  const [guide, setGuide] = useState<{ x?: number; y?: number }>({})
  const reserve = s.zen ? 0 : innerWidth < 750 ? 66 : 85
  const setCam = (c: Camera) => {
    if (!Number.isFinite(c.x + c.y + c.k)) return
    camera.current = c
    drawCam(c)
    const k = Math.round(c.k * 1000) / 1000
    if (e.get().zoom !== k) e.patch({ zoom: k })
  }
  const local = (x: number, y: number) => {
    const rect = surface.current!.getBoundingClientRect()
    return { x: x - rect.left, y: y - rect.top }
  }
  const screenCenter = { x: size.w / 2, y: (size.h + reserve) / 2 }
  function centerAt(p: Point, k = camera.current.k) {
    setCam({ x: screenCenter.x - p.x * k, y: screenCenter.y - p.y * k, k })
  }
  const fit = (bounds = scene.bounds, max = 1.12) => {
    const outer = inflate(bounds, innerWidth < 750 ? 20 : 42)
    let k = clamp(Math.min(size.w / outer.w, (size.h - reserve) / outer.h), 0.025, max)
    if (k >= 0.98 && k < 1.05) k = 1
    if (scene.nodes.length <= 2) k = Math.min(k, 1)
    centerAt(center(bounds), k)
  }
  useLayoutEffect(() => {
    const el = surface.current!
    function measure() {
      const w = el.clientWidth,
        h = el.clientHeight
      setSize((old) => (old.w === w && old.h === h ? old : { w, h }))
    }
    measure()
    const obs = new ResizeObserver(measure)
    obs.observe(el)
    return () => obs.disconnect()
  }, [])
  const prevSize = useRef(size)
  const prevRequest = useRef<typeof s.reveal | undefined>(undefined)
  useLayoutEffect(() => {
    if (!size.w || !size.h) return
    const c = camera.current,
      req = s.reveal
    const fresh = prevRequest.current !== req
    const old = prevSize.current
    prevRequest.current = req
    prevSize.current = size
    const b = scene.lookup.get(req.target ?? '')
    if ((!old.w && req.kind !== 'center') || (fresh && req.kind === 'fit')) {
      stamp.current = 0
      fit()
      return
    }
    const autoScale = Math.min(size.w / (scene.bounds.w + 84), (size.h - reserve) / (scene.bounds.h + 84))
    if (!stamp.current && autoScale >= 0.72 && (!fresh || req.kind === 'show')) {
      fit()
      return
    }
    if (!fresh) {
      if (old.w !== size.w || old.h !== size.h) {
        if (req.kind === 'fit' && !stamp.current) fit()
        else setCam({ ...c, x: c.x + (size.w - old.w) / 2, y: c.y + (size.h - old.h) / 2 })
      }
      return
    }
    if (req.kind === 'step' || req.kind === 'scale') {
      stamp.current = Date.now()
      setCam(zoomAt(c, screenCenter, req.kind === 'scale' ? (req.value ?? 1) : c.k * (req.value ?? 1)))
    } else if (req.kind === 'origin') {
      stamp.current = Date.now()
      centerAt({ x: 0, y: 0 })
    } else if (req.kind === 'center' && b) {
      stamp.current = Date.now()
      centerAt(center(b), Math.max(c.k, innerWidth < 660 ? 0.92 : 0.76))
    } else if (b && req.kind === 'show') {
      const halo = inflate(b, s.editing ? 45 : 24)
      const left = halo.x * c.k + c.x,
        right = x2(halo) * c.k + c.x,
        top = halo.y * c.k + c.y,
        bottom = y2(halo) * c.k + c.y
      const x = left < 6 ? 6 - left : right > size.w - 6 ? size.w - right - 6 : 0
      const y = top < reserve ? reserve - top : bottom > size.h - 10 ? size.h - bottom - 10 : 0
      if (x || y) setCam({ ...c, x: c.x + x, y: c.y + y })
    }
  }, [s.reveal, size, reserve, scene.bounds.w, scene.bounds.h, scene.bounds.x, scene.bounds.y])
  useEffect(() => {
    const el = surface.current!
    const wheel = (ev: WheelEvent) => {
      if ((ev.target as HTMLElement).closest('textarea')) return
      ev.preventDefault()
      stamp.current = Date.now()
      const c = camera.current
      if (
        ev.ctrlKey ||
        ev.metaKey ||
        ev.deltaMode === 1 ||
        (Math.abs(ev.deltaY) >= 80 && !ev.deltaX && !ev.shiftKey && Number.isInteger(ev.deltaY))
      ) {
        const p = local(ev.clientX, ev.clientY)
        const dy = ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaY
        setCam(zoomAt(c, p, c.k * Math.exp(clamp(-dy * (ev.ctrlKey ? 0.009 : 0.002), -0.42, 0.42))))
      } else
        setCam({
          ...c,
          x: c.x - (ev.shiftKey ? ev.deltaY : ev.deltaX),
          y: c.y - (ev.shiftKey ? ev.deltaX : ev.deltaY),
        })
    }
    let lastScale = 1
    const gestureScale = (ev: Event) => {
      const event = ev as Event & { scale: number; clientX: number; clientY: number }
      ev.preventDefault()
      if (ev.type === 'gesturestart') {
        lastScale = 1
        return
      }
      const c = camera.current
      setCam(zoomAt(c, local(event.clientX, event.clientY), (c.k * event.scale) / lastScale))
      lastScale = event.scale
    }
    function hot(ev: KeyboardEvent) {
      if (ev.code !== 'Space' || (ev.target as HTMLElement).matches('input,textarea,[contenteditable=true]'))
        return
      hold.current = ev.type === 'keydown'
      setGrab(hold.current)
    }
    function reset() {
      hold.current = false
      setGrab(false)
      motion.current = undefined
      drawGesture(undefined)
      pointers.current.clear()
    }
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('gesturestart', gestureScale)
    el.addEventListener('gesturechange', gestureScale)
    window.addEventListener('keydown', hot)
    window.addEventListener('keyup', hot)
    window.addEventListener('blur', reset)
    return () => {
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('gesturestart', gestureScale)
      el.removeEventListener('gesturechange', gestureScale)
      window.removeEventListener('keydown', hot)
      window.removeEventListener('keyup', hot)
      window.removeEventListener('blur', reset)
      cancelAnimationFrame(frame.current)
    }
  }, [])
  const matches = useMemo(
    () =>
      s.search && (s.query || hasFilter(s.filters))
        ? new Set(scene.nodes.filter((b) => matching(b.node, s.query, s.filters)).map((b) => b.node.id))
        : undefined,
    [scene, s.search, s.query, s.filters],
  )
  const locateDrop = (pos: Point, g: Gesture) => {
    const p = world(pos, g.camera)
    const list = scene.nodes
    g.dest = undefined
    g.how = undefined
    for (let i = list.length - 1; i >= 0; i--) {
      const b = list[i],
        id = b.node.id
      if (p.x < b.x - 8 || p.x > x2(b) + 8 || p.y < b.y - 6 || p.y > y2(b) + 6) continue
      if (g.ids?.includes(id) || pathTo(index, id).some((n) => g.ids?.includes(n.id))) break
      g.dest = id
      const ratio = (p.y - b.y) / b.h
      g.how = b.group !== 'attached' ? 'child' : ratio < 0.22 ? 'before' : ratio > 0.78 ? 'after' : 'child'
      break
    }
    const moving = scene.lookup.get(g.tid!)
    const guides: { x?: number; y?: number } = {}
    if (
      !g.dest &&
      moving &&
      (['detached', 'callout'].includes(moving.group) || (free && moving.group === 'attached'))
    ) {
      const dx = (pos.x - g.start.x) / g.camera.k,
        dy = (pos.y - g.start.y) / g.camera.k
      for (const b of list) {
        if (b === moving) continue
        if (Math.abs(cx(moving) + dx - cx(b)) < 5 / g.camera.k) guides.x = cx(b)
        if (Math.abs(cy(moving) + dy - cy(b)) < 5 / g.camera.k) guides.y = cy(b)
      }
    }
    setGuide(guides)
  }
  const down = (ev: ReactPointerEvent<HTMLDivElement>) => {
    if (ev.button > 1 || (ev.target as HTMLElement).closest('button,textarea,.mini-map')) return
    surface.current?.focus({ preventScroll: true })
    const p = local(ev.clientX, ev.clientY)
    let tid = target(ev.target, 'data-node-id')
    const action = target(ev.target, 'data-act'),
      decor = target(ev.target, 'data-decor')
    const multi = ev.metaKey || ev.ctrlKey,
      pan = hold.current || ev.button === 1
    pointers.current.set(ev.pointerId, p)
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      motion.current = {
        kind: 'zoom',
        start: p,
        current: p,
        camera: camera.current,
        pinch: { distance: Math.max(1, distance(a, b)), at: mid(a, b) },
      }
      surface.current?.setPointerCapture(ev.pointerId)
      return
    }
    if (!pan && ev.pointerType !== 'touch') ev.preventDefault()
    if (!pan && decor) {
      const which = target(ev.target, 'data-control')
      const rel = which && scene.relations.find((r) => r.relationship.id === decor)
      if (which && rel && !s.readonly) {
        const initial = rel.controls
        motion.current = {
          start: p,
          current: p,
          kind: 'route',
          camera: camera.current,
          route: { key: decor, which, initial, points: initial, axis: rel.axis, origins: rel.origins },
        }
        surface.current!.setPointerCapture(ev.pointerId)
      } else e.selectDecoration(decor)
      return
    }
    if (!pan && tid) {
      if (s.linkFrom) {
        e.pick(tid)
        return
      }
      if (action && !multi) {
        e.select([tid])
        switch (action) {
          case 'fold':
            e.fold(tid)
            break
          case 'add':
            e.add('child')
            break
          case 'note':
          case 'label':
            e.panel('info')
            break
          case 'task':
            e.panel('task')
            break
          case 'comment':
            e.panel('comments')
            break
          case 'marker':
            e.panel('markers')
            break
          case 'audio':
            e.show('audio')
            break
          case 'image':
            e.show(index.get(tid)?.node.zt?.math && !s.readonly ? 'math' : 'image')
            break
          case 'link':
          case 'attachment':
            activateLink(index.get(tid)!.node)
            break
          case 'toggle-task':
            e.toggleTask(tid)
            break
        }
        return
      }
      if (!s.ids.includes(tid) || multi || ev.shiftKey) e.pick(tid, { multi, range: ev.shiftKey })
      if (multi || ev.shiftKey) return
      if (tid === sheet.rootTopic.id || s.readonly) tid = undefined
    }
    const kind = pan ? 'pan' : tid ? 'move' : ev.shiftKey || multi ? 'box' : 'pan'
    motion.current = {
      start: p,
      current: p,
      kind,
      camera: camera.current,
      tid,
      ids: kind === 'move' ? e.ids : undefined,
    }
    surface.current!.setPointerCapture(ev.pointerId)
  }
  const move = (ev: ReactPointerEvent<HTMLDivElement>) => {
    const pos = local(ev.clientX, ev.clientY)
    if (pointers.current.has(ev.pointerId)) pointers.current.set(ev.pointerId, pos)
    const g = motion.current
    if (!g) {
      onCursor?.(world(pos, camera.current))
      return
    }
    if (g.kind === 'zoom' && g.pinch && pointers.current.size > 1) {
      const [a, b] = [...pointers.current.values()]
      const center = mid(a, b),
        c = zoomAt(g.camera, g.pinch.at, (g.camera.k * distance(a, b)) / g.pinch.distance)
      setCam({ ...c, x: c.x + center.x - g.pinch.at.x, y: c.y + center.y - g.pinch.at.y })
      return
    }
    if (!g.drag && distance(pos, g.start) < 5) return
    g.drag = true
    g.current = pos
    if (g.kind === 'pan') {
      stamp.current = Date.now()
      setCam({ ...g.camera, x: g.camera.x + pos.x - g.start.x, y: g.camera.y + pos.y - g.start.y })
    } else if (g.kind === 'route' && g.route) {
      stamp.current = Date.now()
      const r = g.route
      const factor = (r.which === 'both' ? 4 / 3 : 1) / g.camera.k
      const points = r.initial.map((p, i) =>
        r.which === 'both' || r.which === String(i)
          ? {
              x: Math.round(p.x + (pos.x - g.start.x) * factor),
              y: Math.round(p.y + (pos.y - g.start.y) * factor),
            }
          : p,
      )
      g.route = { ...r, points }
    } else if (g.kind === 'move') locateDrop(pos, g)
    drawGesture({ ...g })
  }
  function up(ev: ReactPointerEvent<HTMLDivElement>) {
    pointers.current.delete(ev.pointerId)
    const g = motion.current
    if (!g) return
    motion.current = undefined
    drawGesture(undefined)
    setGuide({})
    if (ev.type === 'pointercancel' || g.kind === 'zoom') return
    if (!g.drag) {
      const actual = document.elementFromPoint(ev.clientX, ev.clientY)
      const id = target(actual, 'data-node-id')
      if (!id && !hold.current && !target(actual, 'data-decor') && ev.button === 0) {
        e.select([])
        e.patch({ linkFrom: undefined })
      } else if (id && g.tid && e.get().ids.length > 1) e.select([id])
    } else if (g.kind === 'move' && g.tid) {
      if (g.dest && g.how) e.move(g.ids!, g.dest, g.how)
      else {
        const t = scene.lookup.get(g.tid)
        if (!t) return
        if (t.group === 'detached' || t.group === 'callout' || ((free || ev.altKey) && t.group === 'attached')) {
          const dx = guide.x != null ? guide.x - cx(t) : (g.current.x - g.start.x) / g.camera.k
          const dy = guide.y != null ? guide.y - cy(t) : (g.current.y - g.start.y) / g.camera.k
          const positions = new Map<string, Point>()
          const detach = ev.altKey && !s.focus && t.group === 'attached'
          for (const entry of topSelected(index, g.ids ?? [g.tid])) {
            const box = scene.lookup.get(entry.node.id)
            if (
              !box ||
              !entry.parent ||
              entry.group === 'summary' ||
              (entry.group === 'attached' && !free && !detach)
            )
              continue
            const parent = detach ? undefined : scene.lookup.get(entry.parent.id)
            const x = cx(box) + dx - (parent ? cx(parent) : 0)
            const y = cy(box) + dy - (parent ? cy(parent) : 0)
            positions.set(entry.node.id, { x: Math.round(x), y: Math.round(y) })
          }
          if (detach) e.float(positions)
          else
            e.update(
              (node) => {
                node.position = positions.get(node.id)
              },
              [...positions.keys()],
            )
        } else if (t.depth === 1 && t.group === 'attached') {
          const pos = world(g.current, g.camera)
          if (pos.x < 0 !== (t.side === 'left'))
            e.update(
              (n) => {
                ;(n.zt ??= {}).side = pos.x < 0 ? 'left' : 'right'
              },
              [g.tid],
            )
          else e.notify('拖到目标主题上可归入分支，拖到上下边缘可排序')
        }
      }
    } else if (g.kind === 'route' && g.route) {
      const { key, points, axis, origins } = g.route
      e.change((sheet) => {
        const rel = sheet.relationships?.find((r) => r.id === key)
        if (rel) rel.controlPoints = { ...rel.controlPoints, ...curveHandles(axis, points, origins) }
      })
    } else if (g.kind === 'box') {
      const box = boxOf(world(g.start, g.camera), world(g.current, g.camera))
      e.select(scene.nodes.filter((n) => intersects(box, n)).map((n) => n.node.id))
    }
  }
  const b = s.editing && scene.lookup.get(s.editing.id)
  const editAt = b
    ? {
        x: (b.x + b.textLeft + b.prefix + b.textWidth / 2) * cam.k + cam.x,
        y: (b.y + b.textTop + b.textHeight / 2) * cam.k + cam.y,
      }
    : undefined
  const transform = 'translate(' + cam.x + ' ' + cam.y + ') scale(' + cam.k + ')'
  const rect = gesture?.kind === 'box' ? boxOf(gesture.start, gesture.current) : undefined
  const view = useMemo(
    () => ({ x: -cam.x / cam.k, y: -cam.y / cam.k, w: size.w / cam.k, h: size.h / cam.k }),
    [cam, size],
  )
  const viewport = useMemo(() => (scene.nodes.length > 450 ? inflate(view, 120) : undefined), [scene, view])
  const isDark = dark(scene.background)
  const drag = gesture?.kind === 'move' ? { ids: gesture.ids!, dest: gesture.dest, how: gesture.how } : undefined
  const area = inflate(scene.bounds, 55)
  return (
    <div
      ref={surface}
      tabIndex={-1}
      data-testid="canvas"
      className={
        'canvas' +
        (grab ? ' grab' : '') +
        (gesture?.kind === 'pan' ? ' grabbing' : '') +
        (s.linkFrom ? ' linking' : '') +
        (isDark ? ' dark-map' : '')
      }
      style={{
        backgroundColor: scene.background,
        backgroundImage: design.dots
          ? 'radial-gradient(circle, ' + (isDark ? '#FFFFFF20' : '#233E6B1B') + ' .82px, transparent 1px)'
          : 'none',
        backgroundPosition: cam.x + 'px ' + cam.y + 'px',
        backgroundSize: clamp(21 * cam.k, 13, 46) + 'px ' + clamp(21 * cam.k, 13, 46) + 'px',
      }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onDoubleClick={(ev) => {
        if (
          s.readonly ||
          target(ev.target, 'data-act') ||
          (ev.target as HTMLElement).closest('button,textarea,.mini-map')
        )
          return
        const actual = document.elementFromPoint(ev.clientX, ev.clientY)
        const tid = target(actual, 'data-node-id')
        const decor = target(actual, 'data-decor')
        if (tid) e.startEdit(tid)
        else if (decor) e.selectDecoration(decor)
        else e.add('detached', world(local(ev.clientX, ev.clientY), cam))
      }}
      onContextMenu={(ev) => {
        if ((ev.target as HTMLElement).closest('textarea')) return
        ev.preventDefault()
        const tid = target(ev.target, 'data-node-id'),
          decor = target(ev.target, 'data-decor')
        if (tid && !selected.has(tid)) e.select([tid])
        if (decor) e.selectDecoration(decor)
        if (!tid && !decor) e.select([])
        e.patch({
          menu: {
            x: ev.clientX,
            y: ev.clientY,
            kind: tid ? 'topic' : decor ? 'decoration' : 'canvas',
            id: tid ?? decor,
            at: world(local(ev.clientX, ev.clientY), cam),
          },
        })
      }}
    >
      <svg width="100%" height="100%" role="tree" aria-label="思维导图" className="stage">
        <g transform={transform}>
          <Drawing
            scene={scene}
            assets={s.doc.assets}
            active={selected}
            interactive
            editing={s.editing?.id}
            decoration={s.decor}
            drag={drag}
            matches={matches}
            spotlight={s.filters?.dim && matches?.size ? matches : undefined}
            viewport={viewport}
            peers={peers}
          />
          {guide.x != null && (
            <line x1={guide.x} x2={guide.x} y1={view.y} y2={y2(view)} stroke="#F45491" strokeDasharray="6 5" />
          )}
          {guide.y != null && (
            <line y1={guide.y} y2={guide.y} x1={view.x} x2={x2(view)} stroke="#F45491" strokeDasharray="6 5" />
          )}
          {peers.map(
            (p) =>
              p.x != null &&
              p.y != null && (
                <g
                  key={p.id}
                  transform={'translate(' + p.x + ' ' + p.y + ') scale(' + 1 / cam.k + ')'}
                  pointerEvents="none"
                >
                  <path d="M0 0L6 19L9 10L18 7Z" fill={p.color} stroke="white" strokeWidth="1.5" />
                  <rect
                    x="12"
                    y="12"
                    width={Math.min(150, p.name.length * 13 + 12)}
                    height="20"
                    rx="5"
                    fill={p.color}
                  />
                  <text x="17" y="26" fontSize="12" fill="white">
                    {p.name.slice(0, 10)}
                  </text>
                </g>
              ),
          )}
        </g>
        {rect && (
          <rect
            x={rect.x}
            y={rect.y}
            width={rect.w}
            height={rect.h}
            fill="#456CFA"
            fillOpacity=".1"
            stroke="#456CFA"
            strokeDasharray="5 3"
          />
        )}
      </svg>
      {b && editAt && (
        <InlineEdit
          key={b.node.id}
          node={b.node}
          editing={s.editing!}
          box={b}
          transform={
            'translate(' +
            editAt.x +
            'px,' +
            editAt.y +
            'px) scale(' +
            clamp(cam.k, 0.8, 2) +
            ') translate(-50%,-50%)'
          }
        />
      )}
      {gesture?.kind === 'move' && (
        <div className="drag-chip" style={{ left: gesture.current.x + 14, top: gesture.current.y + 14 }}>
          {gesture.dest
            ? gesture.how === 'child'
              ? '移为子主题'
              : gesture.how === 'before'
                ? '移到上方'
                : '移到下方'
            : index.get(gesture.tid!)?.node.title}
        </div>
      )}
      {s.linkFrom && (
        <div className="canvas-hint">
          选取另一个主题建立联系
          <Button icon={X} tip="取消联系" onClick={() => e.patch({ linkFrom: undefined })} />
        </div>
      )}
      {focused && !s.linkFrom && (
        <div className="canvas-hint">
          <Button icon={Maximize2} onClick={() => e.patch({ focus: undefined, reveal: { kind: 'fit' } })}>
            返回完整导图
          </Button>
          <span>{focused.title}</span>
        </div>
      )}
      {mini && (
        <div className="mini-map">
          <svg
            width="178"
            height="112"
            viewBox={[area.x, area.y, area.w, area.h].join(' ')}
            onPointerDown={(ev) => {
              const local = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(
                ev.currentTarget.getScreenCTM()!.inverse(),
              )
              centerAt(local)
            }}
          >
            {scene.nodes.map((n) => (
              <rect
                key={n.node.id}
                x={n.x}
                y={n.y}
                width={n.w}
                height={n.h}
                fill={n.look.line}
                rx="6"
                opacity={selected.has(n.node.id) ? 1 : 0.52}
              />
            ))}
            <rect
              x={view.x}
              y={view.y}
              width={view.w}
              height={view.h}
              fill="#5275FC"
              fillOpacity=".06"
              stroke="#5275FC"
              vectorEffect="non-scaling-stroke"
              strokeWidth="1.5"
            />
          </svg>
        </div>
      )}
      {!intersects(scene.bounds, view) && size.w > 0 && (
        <Button icon={LocateFixed} className="back-map outline" onClick={() => fit()}>
          回到导图
        </Button>
      )}
    </div>
  )
}
