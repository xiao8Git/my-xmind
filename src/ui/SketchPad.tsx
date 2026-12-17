import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import {
  ArrowUpRight,
  Check,
  Circle,
  Eraser,
  Minus,
  Move,
  Pencil,
  Redo2,
  Square,
  Trash2,
  Type,
  Undo2,
  type LucideIcon,
} from 'lucide-react'
import {
  type Mark,
  type SketchTool,
  page,
  startSketch,
  sketchEdit,
  shifted,
  hitMark,
  renderMarks,
} from '../core/sketch'
import { clamp, type Point } from '../core/model'
import { Button, Dialog, Rule } from './common'
import { visionImage, type VisionInput } from '../io/vision'

export type SketchImage = VisionInput & { sketch?: Mark[] }
const tools: [SketchTool, string, LucideIcon][] = [
  ['pen', '画笔', Pencil],
  ['box', '矩形', Square],
  ['oval', '椭圆', Circle],
  ['arrow', '箭头', ArrowUpRight],
  ['line', '直线', Minus],
  ['text', '文字', Type],
  ['move', '移动', Move],
  ['erase', '擦除一笔', Eraser],
]
const palette = [
  ['墨色', '#20304b'],
  ['蓝色', '#385ee6'],
  ['绿色', '#138b70'],
  ['橙色', '#de6c17'],
  ['红色', '#d93c58'],
  ['紫色', '#8753d4'],
]
type Gesture = { id: number; start: Point; index: number; tool: SketchTool; initial: Mark[]; draft: Mark[] }
type TextEntry = { index: number; mark: Mark }
export function SketchPad({
  initial,
  close,
  done,
}: {
  initial?: Mark[]
  close: () => void
  done: (v: SketchImage) => void
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const [history, set] = useState(() => startSketch(initial))
  const { now, undo, redo } = history
  const [tool, select] = useState<SketchTool>('pen')
  const [size, setSize] = useState(5)
  const [color, tint] = useState(palette[0][1])
  const [entry, input] = useState<TextEntry>()
  const [saving, wait] = useState(false)
  const [failure, fail] = useState('')
  const [confirm, check] = useState(false)
  const [scale, resize] = useState(1)
  const [active, highlight] = useState(-1)
  const deliver = useRef(new AbortController())
  useLayoutEffect(() => {
    const canvas = ref.current!
    const observer = new ResizeObserver(() => resize(canvas.clientWidth / page.w))
    observer.observe(canvas)
    const ac = new AbortController()
    deliver.current = ac
    return () => {
      observer.disconnect()
      ac.abort()
    }
  }, [])
  function paint(items: Mark[], index = -1) {
    const ctx = ref.current?.getContext('2d')
    if (ctx) renderMarks(ctx, items, index)
  }
  useLayoutEffect(() => {
    paint(now, active)
  }, [now, active])
  function edit(next: Mark[] | 'undo' | 'redo') {
    if (saving) return
    if (Array.isArray(next) && next.length > 600) {
      fail('画笔已满，请先删减部分笔画。')
      paint(now)
      return
    }
    set((h) => sketchEdit(h, next))
    fail('')
    highlight(-1)
    check(false)
  }
  function placeText(value: TextEntry) {
    input(undefined)
    const text = value.mark.text?.trim()
    if (!text) return
    const next = now.slice()
    next[value.index] = shifted({ ...value.mark, text }, { x: 0, y: 0 })
    edit(next)
  }
  function point(ev: PointerEvent<HTMLCanvasElement>) {
    const rect = ev.currentTarget.getBoundingClientRect()
    return {
      x: clamp(((ev.clientX - rect.left) * page.w) / rect.width, 0, page.w),
      y: clamp(((ev.clientY - rect.top) * page.h) / rect.height, 0, page.h),
    }
  }
  function start(ev: PointerEvent<HTMLCanvasElement>) {
    if (ev.button !== 0 || gesture.current || saving || confirm) return
    if (entry) {
      placeText(entry)
      return
    }
    ev.preventDefault()
    const p = point(ev)
    const index = hitMark(now, p)
    if (tool === 'text') {
      if (index >= 0 && now[index].kind === 'text') input({ index, mark: now[index] })
      else
        input({
          index: now.length,
          mark: {
            kind: tool,
            color,
            size: [26, 36, 52][[2, 5, 9].indexOf(size)],
            points: [{ x: Math.min(p.x, page.w - 120), y: Math.min(p.y, page.h - 75) }],
            text: '',
          },
        })
      return
    }
    if (tool === 'erase') {
      if (index >= 0) edit(now.filter((_, i) => i !== index))
      return
    }
    if (tool === 'move' && index < 0) {
      highlight(-1)
      return
    }
    ev.currentTarget.focus({ preventScroll: true })
    if (ev.isTrusted) ev.currentTarget.setPointerCapture(ev.pointerId)
    const target = tool === 'move' ? index : now.length
    const draft = tool === 'move' ? now.slice() : [...now, { kind: tool, size, color, points: [p] }]
    gesture.current = { id: ev.pointerId, start: p, tool, index: target, initial: now, draft }
    paint(draft, tool === 'move' ? index : -1)
  }
  function drag(ev: PointerEvent<HTMLCanvasElement>) {
    const current = gesture.current
    if (!current || current.id !== ev.pointerId) return
    const { start, index, tool, draft, initial } = current
    const p = point(ev)
    if (tool === 'move') draft[index] = shifted(initial[index], { x: p.x - start.x, y: p.y - start.y })
    else if (tool === 'pen') {
      const list = draft[index].points
      const last = list[list.length - 1]
      if (Math.hypot(p.x - last.x, p.y - last.y) > 1 && list.length < 5000) list.push(p)
    } else draft[index].points = [start, p]
    paint(draft, tool === 'move' ? index : -1)
  }
  function finish(ev: PointerEvent<HTMLCanvasElement>, cancel = false) {
    const current = gesture.current
    if (!current || current.id !== ev.pointerId) return
    if (!cancel) drag(ev)
    gesture.current = null
    const { tool, draft, start, index } = current
    const p = point(ev)
    if (!cancel && (tool === 'pen' || Math.hypot(p.x - start.x, p.y - start.y) >= 2)) edit(draft)
    else paint(now)
    if (tool === 'move' && !cancel) {
      highlight(index)
      paint(draft, index)
    }
  }
  async function save() {
    if (!now.length || saving || entry) return
    wait(true)
    fail('')
    try {
      paint(now)
      const blob = await new Promise<Blob | null>((ok) => ref.current!.toBlob(ok, 'image/png'))
      if (!blob) throw new Error('无法处理草图，请重试。')
      const image = await visionImage(new Uint8Array(await blob.arrayBuffer()), deliver.current.signal)
      if (!deliver.current.signal.aborted) done({ ...image, sketch: now })
    } catch (err) {
      fail(err instanceof Error ? err.message : '无法处理草图。')
    } finally {
      wait(false)
    }
  }
  useLayoutEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (saving || entry || gesture.current || ev.isComposing) return
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z') {
        ev.preventDefault()
        edit(ev.shiftKey ? 'redo' : 'undo')
      }
      if (active >= 0 && (ev.key === 'Delete' || ev.key === 'Backspace')) {
        ev.preventDefault()
        edit(now.filter((_, i) => i !== active))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  const leave = () => {
    if (entry) {
      input(undefined)
      return
    }
    if (undo.length && !confirm) {
      check(true)
      return
    }
    close()
  }
  return (
    <Dialog title="手绘草图" className="sketch-dialog" width={990} close={leave}>
      <div className="sketch-tools">
        {tools.map(([name, label, icon]) => (
          <Button
            key={name}
            data-sketch-tool={name}
            icon={icon}
            tip={label}
            size={17}
            disabled={saving || !!entry}
            active={tool === name}
            onClick={() => {
              select(name)
              highlight(-1)
            }}
          />
        ))}
        <Rule />
        {palette.map(([name, c]) => (
          <button
            className="ink-color"
            type="button"
            key={c}
            disabled={saving || !!entry}
            aria-label={name}
            title={name}
            aria-pressed={color === c}
            onClick={() => tint(c)}
            style={{ color: c }}
          />
        ))}
        <Rule />
        {[2, 5, 9].map((w, i) => (
          <button
            className="ink-size"
            type="button"
            aria-pressed={size === w}
            aria-label={['细', '中', '粗'][i]}
            disabled={saving || !!entry}
            key={w}
            onClick={() => setSize(w)}
          >
            <i style={{ height: w + 1, width: w + 1 }} />
          </button>
        ))}
        <span className="grow" />
        <Button
          icon={Undo2}
          size={16}
          disabled={saving || !undo.length || !!entry}
          tip="撤销笔画"
          onClick={() => edit('undo')}
        />
        <Button
          icon={Redo2}
          size={16}
          disabled={saving || !redo.length || !!entry}
          tip="重做笔画"
          onClick={() => edit('redo')}
        />
        <Button
          icon={Trash2}
          size={16}
          disabled={saving || !now.length || !!entry}
          tip={active >= 0 ? '删除选中图形' : '清空画板，可撤销'}
          onClick={() => edit(active < 0 ? [] : now.filter((_, i) => i !== active))}
        />
      </div>
      <div className="sketch-stage">
        <div>
          <canvas
            ref={ref}
            width={page.w}
            height={page.h}
            data-tool={tool}
            aria-label="绘画区"
            tabIndex={0}
            onPointerDown={start}
            onPointerMove={drag}
            onPointerUp={(e) => finish(e)}
            onPointerCancel={(e) => finish(e, true)}
            onLostPointerCapture={(e) => finish(e, true)}
          />
          {entry && (
            <form
              style={{ left: entry.mark.points[0].x * scale, top: entry.mark.points[0].y * scale }}
              onSubmit={(ev) => {
                ev.preventDefault()
                placeText(entry)
              }}
            >
              <input
                autoFocus
                aria-label="草图文字"
                spellCheck={false}
                maxLength={60}
                placeholder="输入文字"
                style={{
                  fontSize: Math.max(12, entry.mark.size * scale),
                  color: entry.mark.color,
                  width: Math.min(
                    (page.w - entry.mark.points[0].x) * scale,
                    Math.max(130, ((entry.mark.text?.length ?? 0) + 1) * entry.mark.size * scale),
                  ),
                }}
                value={entry.mark.text}
                onChange={(ev) => input({ ...entry, mark: { ...entry.mark, text: ev.target.value } })}
              />
              <Button type="submit" icon={Check} size={14} className="primary" tip="放置文字" />
            </form>
          )}
        </div>
      </div>
      <footer className="dialog-actions">
        <small className={failure ? 'danger' : ''}>
          {failure ||
            (confirm
              ? '尚有未添加的笔画，要放弃这次编辑吗？'
              : tool === 'text'
                ? '点击空白处添加文字，点击已有文字可修改。回车放置。'
                : tool === 'move'
                  ? '按住笔画、文字或图形边缘拖动。'
                  : '在画板上画出思路，点击添加后还可再修改。生成时会发送草图给视觉模型。')}
        </small>
        {confirm ? (
          <>
            <Button className="outline" onClick={() => check(false)}>
              继续绘制
            </Button>
            <Button className="red" onClick={close}>
              放弃编辑
            </Button>
          </>
        ) : (
          <>
            <Button className="outline" onClick={leave}>
              取消
            </Button>
            <Button className="primary" disabled={!now.length || !!entry || saving} onClick={() => void save()}>
              {initial ? '更新草图' : '添加草图'}
            </Button>
          </>
        )}
      </footer>
    </Dialog>
  )
}
