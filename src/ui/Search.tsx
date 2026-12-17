import { useMemo, useState, useRef, useEffect } from 'react'
import { ChevronDown, ChevronUp, Replace, Search, X, ArrowDown, ArrowUp, ListFilter } from 'lucide-react'
import { editor as e, useSession, lookup } from '../core/editor'
import { noteOf, comments } from '../core/model'
import { matching, filters, filterOptions, hasFilter, markerLabel, type QueryOptions } from '../core/filter'
import { Button, Toggle } from './common'

export function SearchBox() {
  const s = useSession()
  const field = useRef<HTMLInputElement>(null)
  const [replace, setReplace] = useState(false),
    [next, setNext] = useState('')
  const [expanded, setExpanded] = useState(true)
  const [filter, setFilter] = useState(!!s.filters)
  const o = s.filters
  const current = o?.scope === 'current',
    enabled = hasFilter(o)
  const sheets = useMemo(
    () => (current ? s.doc.sheets.filter((sheet) => sheet.id === s.sid) : s.doc.sheets),
    [current, s.doc.sheets, s.sid],
  )
  const values = useMemo(() => (filter ? filterOptions(sheets) : undefined), [filter, sheets])
  const active = !!s.query || enabled
  const result = useMemo(() => {
    if (!active) return []
    return sheets.flatMap((sheet) =>
      [...lookup(sheet.rootTopic).values()]
        .filter((v) => matching(v.node, s.query, o))
        .map((v) => ({ sheet, node: v.node })),
    )
  }, [sheets, active, s.query, o])
  useEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [])
  const i = result.findIndex((v) => v.node.id === s.ids.at(-1))
  const jump = (where: number) => {
    if (!result.length) return
    const item = result[(result.length + where) % result.length]
    if (!['map', 'outline'].includes(s.view)) e.switchView('map')
    e.jump(item.node.id, item.sheet.id)
    field.current?.focus()
    setExpanded(false)
  }
  const change = (all: boolean) => {
    if (!s.query || !result.length) return
    if (i === -1 && !all) {
      jump(0)
      return
    }
    if (all) {
      const ids = new Set(result.map((v) => v.node.id))
      e.confirm(
        '全部替换',
        '仅替换当前查找结果中 ' + ids.size + ' 个主题的标题、标签与备注里的「' + s.query + '」。此操作可撤销。',
        '替换',
        () => e.replaceText(s.query, next, true, ids),
      )
    } else {
      const to = result[(i + 1) % result.length]
      e.replaceText(s.query, next, false)
      if (result.length > 1) e.jump(to.node.id, to.sheet.id)
    }
  }
  const close = () => e.patch({ search: false, query: '', filters: undefined })
  const update = (settings: QueryOptions) => {
    e.patch({ filters: { ...o, ...settings } })
    setExpanded(true)
  }
  const selectFound = () => {
    const ids = result.filter((item) => item.sheet.id === s.sid).map((item) => item.node.id)
    if (!ids.length) {
      e.notify('当前画布中没有匹配主题。')
      return
    }
    e.select(ids)
    close()
    e.notify('已选中当前画布的 ' + ids.length + ' 个匹配主题')
  }
  return (
    <div className="search-panel" role="search">
      <div className="search-row">
        <div className="field-group">
          <Search size={15} />
          <input
            ref={field}
            aria-label="查找"
            className="search-input"
            placeholder="查找主题、标签或备注"
            value={s.query}
            onChange={(ev) => {
              e.patch({ query: ev.target.value })
              setExpanded(true)
            }}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter' && !ev.nativeEvent.isComposing) {
                ev.preventDefault()
                jump(i < 0 ? 0 : i + (ev.shiftKey ? -1 : 1))
              }
            }}
          />
          {active && (
            <button className="count-btn" onClick={() => setExpanded(!expanded)}>
              {i < 0 ? result.length + ' 项' : i + 1 + '/' + result.length}
              {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>
          )}
        </div>
        <Button
          icon={ArrowUp}
          size={15}
          tip="上一个"
          disabled={!result.length}
          onClick={() => jump(i < 0 ? result.length - 1 : i - 1)}
        />
        <Button icon={ArrowDown} size={15} tip="下一个" disabled={!result.length} onClick={() => jump(i + 1)} />
        <Button
          icon={ListFilter}
          size={16}
          tip="筛选主题"
          active={filter || enabled || current}
          onClick={() => setFilter(!filter)}
        />
        {!s.readonly && (
          <Button icon={Replace} size={16} tip="替换" active={replace} onClick={() => setReplace(!replace)} />
        )}
        <Button icon={X} size={16} tip="关闭查找" onClick={close} />
      </div>
      {filter && values && (
        <div className="search-filters">
          <select
            aria-label="查找范围"
            value={o?.scope ?? 'all'}
            onChange={(ev) =>
              update({ scope: ev.target.value as QueryOptions['scope'], label: '', marker: '', owner: '' })
            }
          >
            <option value="all">全部画布</option>
            <option value="current">仅当前画布</option>
          </select>
          <select
            aria-label="内容类型"
            value={o?.mode ?? 'any'}
            onChange={(ev) => update({ mode: ev.target.value as QueryOptions['mode'] })}
          >
            {Object.entries(filters).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          {(['label', 'marker', 'owner'] as const).map((k, j) => {
            const choices = k === 'label' ? values.labels : k === 'marker' ? values.markers : values.owners
            const title = ['标签', '标记', '负责人'][j]
            if (!choices.length && !o?.[k]) return null
            return (
              <select
                key={k}
                aria-label={'筛选' + title}
                value={o?.[k] ?? ''}
                onChange={(ev) => update({ [k]: ev.target.value })}
              >
                <option value="">全部{title}</option>
                {choices.map((v) => (
                  <option value={v} key={v}>
                    {k === 'marker' ? markerLabel(v) : v}
                  </option>
                ))}
              </select>
            )
          })}
          <Toggle label="淡化其他主题" checked={!!o?.dim} change={(dim) => update({ dim })} />
          <div className="row">
            <button className="text-btn" onClick={() => e.patch({ filters: undefined })}>
              清除筛选
            </button>
            <button className="text-btn" disabled={!result.length} onClick={selectFound}>
              选中当前画布的匹配项
            </button>
          </div>
        </div>
      )}
      {replace && (
        <div className="search-row">
          <input className="grow" value={next} placeholder="替换为…" onChange={(ev) => setNext(ev.target.value)} />
          <Button disabled={!result.length || !s.query} onClick={() => change(false)}>
            替换
          </Button>
          <Button disabled={!result.length || !s.query} onClick={() => change(true)}>
            全部替换
          </Button>
        </div>
      )}
      {active && expanded && (
        <div className="search-results">
          {!result.length && <p>没有找到匹配的内容</p>}
          {result.slice(0, 100).map(({ sheet, node }, idx) => (
            <button key={node.id} className={i === idx ? 'active' : ''} onClick={() => jump(idx)}>
              <strong>{node.title || '未命名主题'}</strong>
              <small>
                {sheet.title}　
                {[
                  node.zt?.task?.owner,
                  node.labels?.join(' · '),
                  o?.mode === 'comments' ? comments(node).find((c) => !c.resolved)?.content : noteOf(node),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </button>
          ))}
          {result.length > 100 && <p>先显示前 100 项，可用方向按钮继续查找。</p>}
        </div>
      )}
    </div>
  )
}
