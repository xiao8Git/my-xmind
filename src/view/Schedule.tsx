import { useMemo, useState } from 'react'
import { CalendarCheck } from 'lucide-react'
import { editor as e, useSession, getSheet } from '../core/editor'
import { span, taskRows, type RowTask } from '../core/tasks'
import { scheduleByDependencies, predecessors } from '../core/schedule'
import { indexTree } from '../core/tree'
import { Dialog, DialogButtons, Toggle, Button } from '../ui/common'

export function ScheduleButton() {
  const s = useSession()
  const [open, setOpen] = useState(false)
  const [work, workingDays] = useState(true)
  const sheet = getSheet(s)
  const plan = useMemo(() => scheduleByDependencies(open ? taskRows(sheet, false) : [], work), [sheet, work, open])
  function apply() {
    if (s.readonly || !plan.changes.length || plan.cycle) return
    e.change((sheet) => {
      const nodes = indexTree(sheet.rootTopic)
      for (const row of plan.changes) {
        const t = nodes.get(row.id)?.node
        if (!t) continue
        ;(t.zt ??= {}).task = { ...t.zt?.task, start: row.start, due: row.due }
      }
    })
    e.notify('已更新 ' + plan.changes.length + ' 项任务的日期')
    setOpen(false)
  }
  return (
    <>
      <Button
        icon={CalendarCheck}
        tip="按依赖排期"
        className="outline"
        size={15}
        onClick={() => setOpen(true)}
        disabled={s.readonly}
      >
        按依赖排期
      </Button>
      {open && (
        <Dialog title="按依赖排期" close={() => setOpen(false)} width={520}>
          <div className="dialog-body">
            <p>
              检查整张画布。未完成的任务最早安排在前置任务结束的下一天，已有开始日期不会提前，已完成的任务保持原样。跳过周末时，截止日可能调整至上一个工作日。
            </p>
            <Toggle label="跳过周六、周日，保留原有工作日数" checked={work} change={workingDays} />
            {!!plan.missing.length && (
              <small className="danger">
                部分前置任务已移除。请先检查「{plan.missing.slice(0, 4).join('、')}」的依赖。
              </small>
            )}
            {plan.cycle ? (
              <p className="danger">存在循环依赖，请解除循环后再排期。</p>
            ) : !plan.changes.length ? (
              <p>当前排期无需调整。点击任务，在详情中添加前置任务。</p>
            ) : (
              <div className="schedule-plan">
                {plan.changes.map((row) => (
                  <div key={row.id}>
                    <strong>{row.name}</strong>
                    <small>{row.before}</small>
                    <span>
                      调整为 {row.start}
                      {row.start !== row.due ? ' 至 ' + row.due : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <DialogButtons
            ok={'调整 ' + plan.changes.length + ' 项'}
            disabled={!plan.changes.length || plan.cycle}
            close={() => setOpen(false)}
            onClick={apply}
          />
        </Dialog>
      )}
    </>
  )
}
export function Dependencies({
  rows,
  start,
  width,
  listWidth,
  length,
}: {
  rows: RowTask[]
  start: number
  width: number
  listWidth: number
  length: number
}) {
  const times = new Map(rows.map((row, i) => [row.node.id, { i, range: span(row) }]))
  return (
    <svg
      className="dependency-graph"
      width={length * width}
      height={rows.length * 51}
      style={{ left: listWidth }}
      aria-hidden="true"
    >
      {rows.map((row, i) => {
        const next = times.get(row.node.id)?.range
        if (!next) return null
        return predecessors(row.node).map((k) => {
          const from = times.get(k)
          if (!from?.range || from.i === i) return null
          const x = (from.range.end + 1 - start) * width,
            y = from.i * 51 + 25
          const ex = (next.start - start) * width - 1,
            ey = i * 51 + 25
          const conflict = next.start <= from.range.end
          const tint = conflict ? '#DA6979' : '#92A1BC'
          const route =
            ex - x >= 26
              ? 'H' + (x + ex) / 2 + 'V' + ey
              : 'h9V' + (y + (ey > y ? 25 : -25)) + 'H' + (ex - 12) + 'V' + ey
          return (
            <g key={k}>
              <path
                d={'M' + x + ' ' + y + route + 'H' + ex}
                fill="none"
                stroke={tint}
                strokeWidth={1.5}
                strokeLinejoin="round"
              />
              <path d={'M' + ex + ' ' + ey + 'l-6 -3v6z'} fill={tint} />
            </g>
          )
        })
      })}
    </svg>
  )
}
