import { useMemo, useState, useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import {
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleDashed,
  ClipboardCheck,
  ExternalLink,
  ListFilter,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react'
import { editor as e, getSheet, useSession } from '../core/editor'
import { type Topic, clamp, newTopic, setMarker, taskMarkers } from '../core/model'
import { insert } from '../core/tree'
import { type RowTask, type BarDrag, taskRows, day, localDay, iso, overdue, span, dragDates } from '../core/tasks'
import { Button, Menu, Item, Dialog, DialogButtons } from '../ui/common'
import { Marker } from './Drawing'
import { blockedTasks, predecessors } from '../core/schedule'
import { Dependencies, ScheduleButton } from './Schedule'

const columns = [
  { name: '待办', icon: Circle, color: '#8794AB', value: 0 },
  { name: '进行中', icon: CircleDashed, color: '#526CF6', value: 50 },
  { name: '已完成', icon: CheckCircle2, color: '#26AE86', value: 100 },
]
function editTask(t: Topic) {
  e.select([t.id])
  e.panel('task')
}
function locate(node: Topic) {
  e.patch({ view: 'map', panel: null, focus: undefined })
  e.jump(node.id)
}
function NewTask({ progress, close }: { progress: number; close: () => void }) {
  const s = useSession(),
    sheet = getSheet(s)
  const [name, setName] = useState('')
  const [parent, setParent] = useState(sheet.rootTopic.id)
  const [owner, setOwner] = useState('')
  const [start, setStart] = useState(iso(localDay()))
  const [due, setDue] = useState(iso(localDay() + 2))
  const [state, setState] = useState(progress)
  function submit() {
    if (!name.trim()) return
    const t = newTopic(name.trim(), { zt: { task: { owner, start, due, progress: state } } })
    setMarker(t, 'task', taskMarkers[state === 0 ? 0 : state === 100 ? 8 : 4])
    e.change(
      (sh) => {
        const root = sh.rootTopic
        const dest = root.children?.attached?.find((n) => n.id === parent) ?? root
        insert(dest, [t])
      },
      { ids: [t.id] },
    )
    close()
  }
  return (
    <Dialog title="新建任务" close={close}>
      <form
        onSubmit={(ev) => {
          ev.preventDefault()
          submit()
        }}
      >
        <div className="dialog-body">
          <label className="stack">
            任务名称
            <input autoFocus placeholder="要完成什么？" value={name} onChange={(ev) => setName(ev.target.value)} />
          </label>
          <label className="stack">
            所属分支
            <select value={parent} onChange={(ev) => setParent(ev.target.value)}>
              {[sheet.rootTopic, ...(sheet.rootTopic.children?.attached ?? [])].map((t) => (
                <option value={t.id} key={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </label>
          <label className="stack">
            负责人
            <input value={owner} placeholder="未分配" onChange={(ev) => setOwner(ev.target.value)} />
          </label>
          <div className="row">
            <label className="stack grow">
              开始日期
              <input
                type="date"
                value={start}
                onChange={(ev) => {
                  const date = ev.target.value
                  setStart(date)
                  if (due && date > due) setDue(date)
                }}
              />
            </label>
            <label className="stack grow">
              截止日期
              <input type="date" value={due} min={start} onChange={(ev) => setDue(ev.target.value)} />
            </label>
          </div>
          <div className="seg">
            {columns.map((c) => (
              <button
                type="button"
                key={c.name}
                className={c.value === state ? 'active' : ''}
                onClick={() => setState(c.value)}
              >
                {c.name}
              </button>
            ))}
          </div>
        </div>
        <DialogButtons disabled={!name.trim()} close={close} ok="创建任务" />
      </form>
    </Dialog>
  )
}
function TaskCard({ task, onDrag }: { task: RowTask; onDrag: (id?: string) => void }) {
  const t = task.node,
    done = task.progress >= 100
  const isSelected = e.get().ids.includes(t.id)
  return (
    <article
      className={'task-card' + (isSelected ? ' active' : '')}
      draggable={!e.get().readonly}
      onDragStart={(ev) => {
        onDrag(t.id)
        ev.dataTransfer.effectAllowed = 'move'
        ev.dataTransfer.setData('application/x-zhitu-id', t.id)
      }}
      onDragEnd={() => onDrag()}
      onClick={() => editTask(t)}
      tabIndex={0}
      onKeyDown={(ev) => {
        if (ev.key === 'Enter') editTask(t)
      }}
    >
      <div className="task-parent">
        <i style={{ background: task.tint }} />
        {task.parent}
        <Button
          tip="在导图中显示"
          icon={ExternalLink}
          size={14}
          onClick={(ev) => {
            ev.stopPropagation()
            locate(t)
          }}
        />
      </div>
      <div className="task-subject">
        <button
          className={'task-check' + (done ? ' done' : '')}
          title={done ? '重新打开' : '完成任务'}
          onClick={(ev) => {
            ev.stopPropagation()
            e.setTask({ progress: done ? 0 : 100 }, [t.id])
          }}
        >
          {done && <Check size={12} strokeWidth={3} />}
        </button>
        <strong className={done ? 'done' : ''}>{t.title}</strong>
        {task.priority && <Marker name={task.priority} size={17} />}
      </div>
      {(t.zt?.task?.milestone || !!predecessors(t).length) && (
        <div className="labels-wrap">
          {t.zt?.task?.milestone && <span className="label">◆ 里程碑</span>}
          {!!predecessors(t).length && <span className="label">{predecessors(t).length} 项前置任务</span>}
        </div>
      )}
      {!!t.labels?.length && (
        <div className="labels-wrap">
          {t.labels.map((l, i) => (
            <span className="label" key={i}>
              {l}
            </span>
          ))}
        </div>
      )}
      {task.progress > 0 && !done && (
        <div className="task-percent">
          <span>
            <i style={{ width: task.progress + '%' }} />
          </span>
          {task.progress}%
        </div>
      )}
      <div className="card-foot">
        <span className={overdue(task) ? 'danger' : ''}>
          <CalendarDays size={14} />
          {task.due ? task.due.slice(5).replace('-', '/') : '未排期'}
          {overdue(task) ? ' · 逾期' : ''}
        </span>
        {task.paused && <span>暂停</span>}
        {task.owner && (
          <span>
            <i>{task.owner.slice(0, 1)}</i>
            {task.owner}
          </span>
        )}
      </div>
    </article>
  )
}
function Board({ rows, add }: { rows: RowTask[]; add: (n: number) => void }) {
  const [over, setOver] = useState<number>()
  const drag = useRef<string | undefined>(undefined)
  return (
    <div className="board">
      {columns.map((column, i) => {
        const list = rows.filter((t) => i === (t.progress === 100 ? 2 : t.progress === 0 ? 0 : 1))
        const Icon = column.icon
        return (
          <section
            key={column.name}
            className={'board-column' + (over === i ? ' drop' : '')}
            onDragOver={(ev) => {
              if (!drag.current) return
              ev.preventDefault()
              ev.dataTransfer.dropEffect = 'move'
              setOver(i)
            }}
            onDragLeave={(ev) => {
              if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) setOver(undefined)
            }}
            onDrop={(ev) => {
              if (!drag.current) return
              ev.preventDefault()
              if (!list.some((t) => t.node.id === drag.current))
                e.setTask({ progress: column.value }, [drag.current])
              setOver(undefined)
              drag.current = undefined
            }}
          >
            <header>
              <Icon color={column.color} size={17} />
              <h3>{column.name}</h3>
              <span>{list.length}</span>
              <Button icon={Plus} size={16} tip={'新建任务 · ' + column.name} onClick={() => add(column.value)} />
            </header>
            <div className="cards">
              {list.map((t) => (
                <TaskCard
                  key={t.node.id}
                  task={t}
                  onDrag={(id) => {
                    drag.current = id
                    if (!id) setOver(undefined)
                  }}
                />
              ))}
              <button className="add-card" onClick={() => add(column.value)}>
                <Plus size={16} /> 添加任务
              </button>
            </div>
          </section>
        )
      })}
    </div>
  )
}
interface MovingBar {
  id: string
  from: number
  mode: BarDrag
  a: number
  b: number
  delta: number
}
function Gantt({ rows }: { rows: RowTask[] }) {
  const container = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(36)
  const [moving, setMoving] = useState<MovingBar>()
  const [offset, setOffset] = useState(0)
  const today = localDay()
  const spans = rows.map(span).filter(Boolean) as { start: number; end: number }[]
  const low = Math.min(...spans.map((t) => t.start), today),
    high = Math.max(...spans.map((t) => t.end), today)
  const start = Math.max(today - 730, low) - 8 + offset
  const length = clamp(Math.min(today + 730, high) - start + offset + 28, 38, 1490)
  const dates = Array.from({ length }, (_, i) => start + i)
  const first = spans[0]?.start
  const listWidth = window.innerWidth < 700 ? 152 : 249
  const go = (d: number) => {
    const el = container.current
    if (el) el.scrollLeft = (d - start + 0.5) * width - (el.clientWidth - listWidth) / 2
  }
  const sid = e.get().sid
  useLayoutEffect(() => {
    go(first !== undefined && Math.abs(first - today) > 20 ? first : today)
  }, [width, sid])
  const groups: { label: string; len: number }[] = []
  for (const date of dates) {
    const label = iso(date).slice(0, 7)
    const last = groups.at(-1)
    if (last?.label === label) last.len++
    else groups.push({ label, len: 1 })
  }
  const down = (ev: ReactPointerEvent<HTMLDivElement>, task: RowTask) => {
    if (ev.button !== 0 || e.get().readonly) return
    const target = (ev.target as Element).closest<HTMLElement>('[data-bar]')
    const rect = ev.currentTarget.getBoundingClientRect()
    const at = start + Math.floor((ev.clientX - rect.left) / width)
    const dates = target && span(task)
    ev.preventDefault()
    ev.currentTarget.setPointerCapture(ev.pointerId)
    setMoving({
      id: task.node.id,
      from: ev.clientX,
      mode: (target?.dataset.bar ?? 'new') as BarDrag,
      a: dates?.start ?? at,
      b: dates?.end ?? at,
      delta: 0,
    })
  }
  const datesFor = (m: MovingBar) =>
    e.index.get(m.id)?.node.zt?.task?.milestone
      ? { a: m.a + m.delta, b: m.a + m.delta }
      : dragDates(m.a, m.b, m.mode, m.delta)
  const finish = () => {
    if (!moving) return
    const { a, b } = datesFor(moving)
    if (moving.delta !== 0 || moving.mode === 'new') e.setTask({ start: iso(a), due: iso(b) }, [moving.id])
    else {
      const node = e.index.get(moving.id)?.node
      if (node) editTask(node)
    }
    setMoving(undefined)
  }
  return (
    <div className="gantt">
      <div className="gantt-toolbar">
        <div className="row">
          <Button icon={ChevronLeft} size={14} tip="向前四周" onClick={() => setOffset(offset - 28)} />
          <Button
            className="outline"
            onClick={() => {
              setOffset(0)
              if (!offset) go(today)
              else
                requestAnimationFrame(() => {
                  if (container.current)
                    container.current.scrollLeft =
                      (today - start + offset + 0.5) * width - (container.current.clientWidth - listWidth) / 2
                })
            }}
          >
            今天
          </Button>
          <Button icon={ChevronRight} size={14} tip="向后四周" onClick={() => setOffset(offset + 28)} />
        </div>
        <small>拖动调整排期，拖动两端改变工期</small>
        <ScheduleButton />
        <div className="seg">
          {[
            [36, '日'],
            [17, '周'],
            [6, '月'],
          ].map(([k, label]) => (
            <button key={k} className={k === width ? 'active' : ''} onClick={() => setWidth(Number(k))}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="gantt-scroll" ref={container}>
        <div className="gantt-body" style={{ width: listWidth + length * width }}>
          <header className="gantt-head">
            <div className="task-cell" style={{ width: listWidth }}>
              任务名称<span>进度</span>
            </div>
            <div className="gantt-axis">
              <div>
                {groups.map((g) => (
                  <strong style={{ width: g.len * width }} key={g.label}>
                    <b style={{ left: listWidth + 10 }}>
                      {g.len * width > 115
                        ? g.label.replace('-', ' 年 ') + ' 月'
                        : g.len * width > 46
                          ? g.label.slice(5) + ' 月'
                          : ''}
                    </b>
                  </strong>
                ))}
              </div>
              <div>
                {dates.map((d) => {
                  const date = new Date(d * 86400000),
                    week = date.getUTCDay(),
                    day = date.getUTCDate()
                  return (
                    <span
                      key={d}
                      className={d === today ? 'today' : week === 0 || week === 6 ? 'weekend' : ''}
                      style={{ width }}
                    >
                      {width > 20 ? (
                        <>
                          <span>{day}</span>
                          <small>{'日一二三四五六'[week]}</small>
                        </>
                      ) : width > 6 ? (
                        week === 1 ? (
                          day
                        ) : (
                          ''
                        )
                      ) : day === 1 || day === 15 ? (
                        day
                      ) : (
                        ''
                      )}
                    </span>
                  )
                })}
              </div>
            </div>
          </header>
          <div className="gantt-grid" style={{ left: listWidth, backgroundSize: width + 'px 100%' }}>
            {dates.map(
              (d) =>
                [0, 6].includes(new Date(d * 86400000).getUTCDay()) && (
                  <i key={d} style={{ left: (d - start) * width, width }} />
                ),
            )}
            {today >= start && today < start + length && <b style={{ left: (today - start + 0.5) * width }} />}
          </div>
          {!moving && (
            <Dependencies rows={rows} start={start} listWidth={listWidth} length={length} width={width} />
          )}
          {rows.map((t) => {
            const id = t.node.id,
              m = moving?.id === id ? moving : undefined
            const normal = span(t)
            const time = m ? datesFor(m) : normal ? { a: normal.start, b: normal.end } : undefined
            const barWidth = time ? (time.b - time.a + 1) * width : 0
            return (
              <div key={id} className={'gantt-row' + (e.get().ids.includes(id) ? ' selected' : '')}>
                <button className="task-cell" style={{ width: listWidth }} onClick={() => editTask(t.node)}>
                  <i style={{ background: t.tint }} />
                  <strong>
                    {t.node.zt?.task?.milestone ? '◆ ' : ''}
                    {t.node.title}
                  </strong>
                  <span>{t.progress}%</span>
                </button>
                <div
                  className="bar-lane"
                  onPointerDown={(ev) => down(ev, t)}
                  onPointerMove={(ev) => {
                    if (m) setMoving({ ...m, delta: Math.round((ev.clientX - m.from) / width) })
                  }}
                  onPointerCancel={() => setMoving(undefined)}
                  onPointerUp={finish}
                >
                  {time && t.node.zt?.task?.milestone && (
                    <div
                      className="time-milestone"
                      data-bar="move"
                      title={iso(time.a) + ' · ' + t.node.title}
                      style={{ left: (time.a - start + 0.5) * width - 9, background: t.tint }}
                    />
                  )}
                  {time && !t.node.zt?.task?.milestone && (
                    <div
                      className={'time-bar' + (m ? ' moving' : '')}
                      data-bar="move"
                      title={iso(time.a) + ' 至 ' + iso(time.b)}
                      style={{
                        left: (time.a - start) * width + 1,
                        width: Math.max(5, barWidth - 2),
                        background: t.tint + '3D',
                        color: t.tint,
                      }}
                    >
                      <div className="time-progress" style={{ width: t.progress + '%', background: t.tint }} />
                      {barWidth > 14 && (
                        <>
                          <i data-bar="start" />
                          <i data-bar="end" />
                        </>
                      )}
                      {barWidth > 60 && <span>{time.b - time.a + 1} 天</span>}
                    </div>
                  )}
                  {m && time && (
                    <div className="bar-label" style={{ left: (time.a - start) * width }}>
                      {iso(time.a).slice(5)} — {iso(time.b).slice(5)} · {time.b - time.a + 1} 天
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
export function Tasks() {
  const s = useSession(),
    sheet = getSheet(s)
  const [leaves, setLeaves] = useState(false)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState('全部任务')
  const [create, setCreate] = useState<number>()
  const list = useMemo(() => taskRows(sheet, leaves), [sheet, leaves])
  const blocked = useMemo(() => blockedTasks(list), [list])
  const owners = [...new Set(list.map((t) => t.owner).filter(Boolean))]
  const rows = list.filter((t) => {
    if (
      q &&
      !(t.node.title + ' ' + t.parent + ' ' + t.owner + ' ' + t.node.labels?.join(' '))
        .toLowerCase()
        .includes(q.toLowerCase())
    )
      return false
    if (filter === '全部任务') return true
    if (filter === '已逾期') return overdue(t)
    if (filter === '未排期') return day(t.due) == null && day(t.start) == null
    if (filter === '里程碑') return !!t.node.zt?.task?.milestone
    if (filter === '等待前置任务') return blocked.has(t.node.id)
    if (filter === '未分配') return !t.owner
    return t.owner === filter
  })
  const add = (n: number) => {
    if (e.writable()) setCreate(n)
  }
  const done = list.filter((t) => t.progress === 100).length
  return (
    <div className="tasks">
      <header className="tasks-header">
        <div className="tasks-title">
          <h2>{sheet.rootTopic.title}</h2>
          <span>
            {done} / {list.length} 已完成
          </span>
        </div>
        <div className="task-controls">
          <div className="field-group">
            <Search size={15} />
            <input placeholder="搜索任务" value={q} onChange={(ev) => setQ(ev.target.value)} />
            {q && <Button icon={X} size={14} tip="清除" onClick={() => setQ('')} />}
          </div>
          <Menu
            align="end"
            trigger={
              <Button icon={ListFilter} size={16} className="outline">
                {filter}
              </Button>
            }
          >
            {['全部任务', '已逾期', '未排期', '未分配', '里程碑', '等待前置任务', ...owners].map((v) => (
              <Item key={v} label={v} active={filter === v} onClick={() => setFilter(v)} />
            ))}
          </Menu>
          <Button
            icon={SlidersHorizontal}
            size={16}
            className="outline"
            active={leaves}
            tip="将所有末级主题加入视图"
            onClick={() => setLeaves(!leaves)}
          >
            末级主题
          </Button>
          <Button
            className="outline"
            icon={Sparkles}
            tip="更新导图中的任务"
            size={16}
            data-update-tasks
            onClick={() => e.ai('update')}
          >
            更新任务
          </Button>
          <Button className="primary" icon={Plus} size={17} onClick={() => add(0)}>
            新建任务
          </Button>
        </div>
      </header>
      {!rows.length ? (
        <div className="empty-tasks">
          <ClipboardCheck size={36} />
          <h2>{list.length ? '没有匹配的任务' : '此画布还没有任务'}</h2>
          <p>{list.length ? '试试清除搜索和筛选条件。' : '新建任务，或把导图的末级主题加入看板和甘特图。'}</p>
          <Button
            className="outline"
            onClick={() => {
              setQ('')
              setFilter('全部任务')
              setLeaves(!list.length)
            }}
          >
            {list.length ? '清除筛选' : '显示末级主题'}
          </Button>
        </div>
      ) : s.view === 'board' ? (
        <Board rows={rows} add={add} />
      ) : (
        <Gantt rows={rows} />
      )}
      {create !== undefined && <NewTask progress={create} close={() => setCreate(undefined)} />}
    </div>
  )
}
