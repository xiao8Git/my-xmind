import { useState } from 'react'
import { CalendarRange, ChevronDown, ChevronRight, FileSpreadsheet, X } from 'lucide-react'
import { type TaskDraft, scheduleDrafts, taskSheet } from '../core/taskDraft'
import { editor } from '../core/editor'
import { type Topic } from '../core/model'
import { visit } from '../core/tree'
import { excelWorkbook } from '../io/xlsx'
import { download } from '../io/bridge'
import { Button } from './common'

export function AiTasks({
  fields,
  change,
  nodes,
  skip,
  tree,
}: {
  fields: TaskDraft[]
  change: (updates: TaskDraft[]) => void
  nodes: Topic[]
  skip: number[]
  tree?: { root: Topic; nodes: Topic[] }
}) {
  const [active, setActive] = useState<number>()
  const [weekdays, setWeekdays] = useState(false)
  const [message, show] = useState('')
  const omitted = new Set(skip)
  const group: number[] = []
  nodes.forEach((node, i) =>
    visit(node, ({ node: topic }) => {
      if (!topic.children?.attached?.length && topic.zt?.task) group.push(i)
    }),
  )
  const selected = fields.filter((_, i) => !omitted.has(group[i]))
  const update = (idx: number, patch: Partial<TaskDraft>) => {
    show('')
    change(fields.map((row, i) => (idx === i ? { ...row, ...patch } : row)))
  }
  const auto = () => {
    try {
      const next = scheduleDrafts(fields, weekdays)
      const count = next.filter((n, i) => n !== fields[i]).length
      if (count) change(next)
      show(count ? '已调整 ' + count + ' 项日期，仅影响预览。' : '当前排期无需调整。')
    } catch (error) {
      show(error instanceof Error ? error.message : '请检查日期和依赖。')
    }
  }
  async function excel() {
    if (!tree) return
    try {
      const title = '工作计划'
      const selected = tree.nodes.filter((_, i) => !omitted.has(i))
      if (!selected.length) throw new Error('请至少勾选一个分支。')
      const sheet = taskSheet(tree.root, selected, title)
      const bytes = excelWorkbook([sheet])
      const saved = await download(
        title + '.xlsx',
        bytes,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      )
      if (saved) editor.notify('已导出 ' + saved.name)
    } catch (error) {
      editor.error(error)
    }
  }
  return (
    <div className="ai-tasks">
      <div className="ai-task-actions">
        <strong>{selected.length} 项任务</strong>
        <label>
          <input type="checkbox" checked={weekdays} onChange={(ev) => setWeekdays(ev.target.checked)} />
          跳过周末
        </label>
        <Button icon={CalendarRange} size={14} className="outline" disabled={!selected.length} onClick={auto}>
          按依赖排期
        </Button>
        <Button
          icon={FileSpreadsheet}
          size={14}
          className="outline"
          disabled={!tree || !selected.length}
          onClick={() => void excel()}
        >
          导出 Excel
        </Button>
      </div>
      {message && <small className="ai-task-message">{message}</small>}
      {fields.map((row, i) => {
        const open = i === active
        const excluded = omitted.has(group[i])
        const days = [...new Set([row.start, row.due].filter(Boolean))].join(' 至 ')
        return (
          <section key={i} className={excluded ? 'muted' : undefined}>
            {i === 0 || fields[i - 1].stage !== row.stage ? <b>{row.stage || '待办清单'}</b> : null}
            <button
              className="ai-task-head"
              aria-expanded={open}
              disabled={excluded}
              onClick={() => setActive(open ? undefined : i)}
            >
              <span>T{i + 1}</span>
              <div>
                <strong>{row.title || '请填写任务名称'}</strong>
                <small>
                  {excluded
                    ? '该分支未勾选'
                    : [
                        row.owner,
                        days || '未排期',
                        row.priority ? 'P' + row.priority : '',
                        row.milestone ? '里程碑' : '',
                        row.before.length ? '前置 ' + row.before.map((n) => 'T' + (n + 1)).join('、') : '',
                        row.progress ? row.progress + '%' : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                </small>
              </div>
              {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            </button>
            {open && !excluded && (
              <div className="ai-task-editor">
                <label className="full">
                  任务名称
                  <input
                    value={row.title}
                    maxLength={300}
                    onChange={(ev) => update(i, { title: ev.target.value })}
                  />
                </label>
                <label>
                  负责人
                  <input
                    value={row.owner}
                    maxLength={48}
                    placeholder="待确认"
                    onChange={(ev) => update(i, { owner: ev.target.value })}
                  />
                </label>
                <label>
                  优先级
                  <select value={row.priority} onChange={(ev) => update(i, { priority: Number(ev.target.value) })}>
                    <option value="0">未设定</option>
                    {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                      <option key={n} value={n}>
                        P{n}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  开始日期
                  <input
                    type="date"
                    value={row.start}
                    onChange={(ev) =>
                      update(i, { start: ev.target.value, ...(row.milestone ? { due: ev.target.value } : {}) })
                    }
                  />
                </label>
                <label>
                  截止日期
                  <input
                    type="date"
                    value={row.due}
                    onChange={(ev) =>
                      update(i, { due: ev.target.value, ...(row.milestone ? { start: ev.target.value } : {}) })
                    }
                  />
                </label>
                <label>
                  进度 {row.progress}%
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={row.progress}
                    onChange={(ev) => update(i, { progress: Number(ev.target.value) })}
                  />
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={row.milestone}
                    onChange={(ev) =>
                      update(i, {
                        milestone: ev.target.checked,
                        ...(ev.target.checked ? { start: row.due || row.start, due: row.due || row.start } : {}),
                      })
                    }
                  />
                  里程碑
                </label>
                {fields.length > 1 && (
                  <label className="full">
                    前置任务
                    <select
                      value=""
                      onChange={(ev) => {
                        if (ev.target.value) update(i, { before: [...row.before, Number(ev.target.value)] })
                      }}
                    >
                      <option value="">添加前置任务…</option>
                      {fields.map((option, n) =>
                        n !== i && !row.before.includes(n) && !omitted.has(group[n]) ? (
                          <option value={n} key={n}>
                            T{n + 1} · {option.title}
                          </option>
                        ) : null,
                      )}
                    </select>
                  </label>
                )}
                <div className="full">
                  {row.before.map((n) => (
                    <Button
                      key={n}
                      icon={X}
                      size={13}
                      tip={'移除前置任务 T' + (n + 1)}
                      onClick={() => update(i, { before: row.before.filter((p) => p !== n) })}
                    >
                      T{n + 1} · {fields[n].title}
                    </Button>
                  ))}
                </div>
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}
