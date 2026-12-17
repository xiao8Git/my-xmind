import { useMemo } from 'react'
import { ArrowRight, CalendarClock } from 'lucide-react'
import { type Doc, type Topic } from '../core/model'
import { indexTree } from '../core/tree'
import { iso, localDay } from '../core/tasks'
import {
  type TaskBatch,
  type TaskField,
  currentTask,
  describeField,
  fieldOrder,
  nextTask,
  batchFilters,
  taskFields,
} from '../core/taskEdit'
import { type ProposalEdit } from '../io/proposals'

const defaults: Record<TaskField, string> = {
  owner: '',
  priority: '1',
  progress: '100',
  start: '',
  due: '',
  shiftDays: '2',
  shiftDue: '1',
  milestone: 'true',
}
function Field({
  field,
  value,
  change,
  disabled,
}: {
  field: TaskField
  value: string
  change: (next: string) => void
  disabled: boolean
}) {
  const props = {
    'aria-label': taskFields[field],
    disabled,
    value,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => change(e.target.value),
  }
  if (field === 'owner') return <input {...props} maxLength={80} placeholder="姓名或团队" />
  if (field === 'start' || field === 'due')
    return <input {...props} type="date" min="1000-01-01" max="9999-12-31" />
  if (field === 'milestone')
    return (
      <select {...props}>
        <option value="true">设为里程碑</option>
        <option value="false">设为普通任务</option>
      </select>
    )
  if (field === 'priority')
    return (
      <select {...props}>
        {[1, 2, 3, 4, 5, 6, 7].map((n) => (
          <option value={n} key={n}>
            P{n}
          </option>
        ))}
      </select>
    )
  const pct = field === 'progress'
  return (
    <div className="task-update-number">
      <input {...props} type="number" min={pct ? 0 : -3650} max={pct ? 100 : 3650} step="1" />
      <span>{pct ? '%' : '天'}</span>
    </div>
  )
}

export function TaskBatchOptions({
  value,
  change,
  busy,
}: {
  value: TaskBatch
  change: (next: TaskBatch) => void
  busy: boolean
}) {
  const { field, filter } = value
  return (
    <div className="ai-template ai-batch">
      <div className="ai-scope">
        <label>筛选</label>
        <select
          disabled={busy}
          aria-label="筛选待更新的任务"
          value={filter}
          onChange={(ev) => change({ ...value, filter: ev.target.value as TaskBatch['filter'] })}
        >
          {Object.entries(batchFilters).map(([k, name]) => (
            <option value={k} key={k}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <div className="ai-scope">
        <label>更新</label>
        <select
          disabled={busy}
          aria-label="批量更新字段"
          value={field}
          onChange={(ev) => {
            const k = ev.target.value as TaskField
            change({ ...value, field: k, value: k === 'start' || k === 'due' ? iso(localDay()) : defaults[k] })
          }}
        >
          {fieldOrder.map((k) => (
            <option key={k} value={k}>
              {taskFields[k]}
            </option>
          ))}
        </select>
      </div>
      <Field
        field={field}
        disabled={busy}
        value={value.value}
        change={(next) => change({ ...value, value: next })}
      />
      <small>
        {field === 'shiftDays' || field === 'shiftDue'
          ? '正数推迟，负数提前，按自然日计算。没有对应日期的任务会提示并跳过。'
          : '预览显示变化的任务，可单独改值或取消勾选。'}
        此操作只在本机运行。
      </small>
    </div>
  )
}
export function useOriginalTasks(base: Doc, changes: ProposalEdit[]) {
  return useMemo(() => {
    const rows = new Map<number, Topic>()
    const targets = changes.flatMap((c) => (c.op === 'task' && c.target ? [c.target] : []))
    for (const sid of new Set(targets.map((t) => t.sid))) {
      const sheet = base.sheets.find((s) => s.id === sid)
      if (!sheet) continue
      const index = indexTree(sheet.rootTopic)
      for (const t of targets)
        if (t.sid === sid) {
          const original = index.get(t.tid)?.node
          if (original) rows.set(t.n, original)
        }
    }
    return rows
  }, [base, changes])
}
function toggle<T>(values: T[] | undefined, key: T) {
  return values?.includes(key) ? values.filter((k) => k !== key) : [...(values ?? []), key]
}
export function AiTaskUpdate({
  item,
  original,
  edit,
  disabled,
}: {
  item: ProposalEdit
  original?: Topic
  edit: (next: ProposalEdit) => void
  disabled: boolean
}) {
  const ref = item.target
  if (!ref || !original || !item.task) return null
  const before = currentTask(original)
  const task = item.task
  const fields = fieldOrder.filter((k) => task[k] !== undefined)
  const available = fieldOrder.filter((k) => !fields.includes(k))
  const active = fields.filter((k) => !item.omitFields?.includes(k))
  let next
  try {
    next = nextTask(original, Object.fromEntries(active.map((k) => [k, task[k]])))
  } catch {
    /* invalid edits are shown by the shared preview validator */
  }
  const dateRange = (v: typeof before) => {
    if (!v.start && !v.due) return '未排期'
    return v.start === v.due ? v.start : (v.start || '未定') + ' 至 ' + (v.due || '未定')
  }
  const editField = (k: TaskField, v: string) => {
    const val =
      k === 'milestone'
        ? v === 'true'
        : k === 'owner' || k === 'start' || k === 'due'
          ? v
          : v === ''
            ? NaN
            : Number(v)
    const incompatible: Partial<Record<TaskField, TaskField[]>> = {
      shiftDays: ['start', 'due', 'shiftDue'],
      shiftDue: ['shiftDays', 'due'],
      start: ['shiftDays'],
      due: ['shiftDays', 'shiftDue'],
    }
    const omitFields =
      task[k] !== undefined
        ? item.omitFields
        : Array.from(
            new Set([
              ...(item.omitFields ?? []),
              ...(incompatible[k] ?? []).filter((key) => fields.includes(key)),
            ]),
          )
    edit({ ...item, omitFields, task: { ...task, [k]: val } })
  }
  return (
    <div className="ai-task-update">
      <div className="ai-edit-label">
        <em>更新任务</em>
        <b>
          [{ref.n}] {ref.title}
        </b>
        {!!available.length && (
          <select
            className="add-task-field"
            aria-label={'补充任务字段 · ' + ref.title}
            value=""
            disabled={disabled}
            onChange={(ev) => {
              const key = ev.target.value as TaskField
              if (!available.includes(key)) return
              const preset =
                key === 'shiftDays' || key === 'shiftDue'
                  ? '1'
                  : key === 'priority'
                    ? String(before.priority || 1)
                    : key === 'milestone'
                      ? String(!before.milestone)
                      : String(before[key])
              editField(key, preset)
            }}
          >
            <option value="" disabled>
              ＋ 补充字段
            </option>
            {available.map((key) => (
              <option value={key} key={key}>
                {taskFields[key]}
              </option>
            ))}
          </select>
        )}
      </div>
      {fields.map((k) => {
        const shift = k === 'shiftDays' || k === 'shiftDue'
        const value = task[k]
        const checked = active.includes(k)
        const paused = k === 'progress' && original.markers?.some((m) => m.markerId === 'task-pause')
        return (
          <div key={k} className={'task-update-row' + (checked ? '' : ' omitted')}>
            <label>
              <input
                type="checkbox"
                aria-label={'采纳' + taskFields[k]}
                disabled={disabled}
                checked={checked}
                onChange={() => edit({ ...item, omitFields: toggle(item.omitFields, k) })}
              />
              {taskFields[k]}
            </label>
            <span>
              {shift
                ? Number(value) < 0
                  ? '提前'
                  : Number(value) > 0
                    ? '推迟'
                    : '天数'
                : paused
                  ? '已暂停'
                  : describeField(k, before[k])}
            </span>
            <ArrowRight size={13} />
            <Field
              field={k}
              value={Number.isNaN(value) ? '' : String(value)}
              change={(v) => editField(k, v)}
              disabled={disabled || !checked}
            />
          </div>
        )
      })}
      {item.members?.map((r) => (
        <label key={r.n} className="task-dependency">
          <input
            type="checkbox"
            disabled={disabled}
            checked={!item.excluded?.includes(r.n)}
            onChange={() => edit({ ...item, excluded: toggle(item.excluded, r.n) })}
          />
          新增前置任务 · [{r.n}] {r.title}
        </label>
      ))}
      {next && (next.start !== before.start || next.due !== before.due) && (
        <small className="task-updated-dates">
          <CalendarClock size={14} />
          {dateRange(before)}
          <ArrowRight size={13} />
          <strong>{dateRange(next)}</strong>
        </small>
      )}
    </div>
  )
}
