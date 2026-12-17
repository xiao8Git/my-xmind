import { useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import {
  ChevronDown,
  ChevronRight,
  GripVertical,
  Link2,
  ListCollapse,
  ListTree,
  Minus,
  NotebookPen,
  Paperclip,
  Plus,
} from 'lucide-react'
import { editor as e, getSheet, useSession } from '../core/editor'
import { indexTree, children } from '../core/tree'
import { noteOf, type Topic } from '../core/model'
import { designOf } from '../core/design'
import { openHref } from '../io/files'
import { imageURL } from '../io/assets'
import { Button } from '../ui/common'
import { Marker, topicIcons } from './Drawing'
import { titleRuns, runCss } from '../core/rich'
import { matching, hasFilter } from '../core/filter'
import { topicNumbers } from '../core/extensions'
import { InlineEdit } from './InlineEdit'

const groups = { summary: '概要', callout: '标注', detached: '自由主题' }
function RowTitle({ t, number }: { t: Topic; number?: string }) {
  return (
    <>
      {number && <span className="outline-number">{number}</span>}
      {t.zt?.icon &&
        Object.hasOwn(topicIcons, t.zt.icon) &&
        (() => {
          const Icon = topicIcons[t.zt.icon]
          return <Icon size={17} />
        })()}
      {t.markers?.map((m, i) => (
        <button
          key={i}
          title={m.markerId}
          onClick={(ev) => {
            ev.stopPropagation()
            e.select([t.id])
            if (m.markerId.startsWith('task-')) e.toggleTask(t.id)
            else e.panel('markers')
          }}
        >
          <Marker name={m.markerId} size={16} />
        </button>
      ))}
      <span className="outline-text">
        {t.title
          ? titleRuns(t.title, t.attributedTitle).map((run, i) => (
              <span key={i} style={runCss(run)}>
                {run.text}
              </span>
            ))
          : '未命名主题'}
      </span>
    </>
  )
}
export function Outline() {
  const s = useSession(),
    sheet = getSheet(s),
    root = sheet.rootTopic
  const [notes, setNotes] = useState(true)
  const [drop, setDrop] = useState<{ id: string; how: 'before' | 'after' | 'child' }>()
  const dragging = useRef<string[]>([])
  const numbering = useMemo(() => topicNumbers(root), [root])
  const rows = useMemo(() => [...indexTree(root, true).values()], [root])
  const activeRef = useRef<HTMLDivElement>(null)
  const el = useRef<HTMLDivElement>(null)
  const design = designOf(sheet)
  const active = s.ids.at(-1)
  useLayoutEffect(() => {
    if (s.reveal.kind === 'fit') el.current?.scrollTo({ top: 0 })
    else activeRef.current?.scrollIntoView({ block: s.reveal.kind === 'center' ? 'center' : 'nearest' })
  }, [s.sid, s.reveal, s.editing])
  const dragOver = (event: DragEvent<HTMLElement>, id: string) => {
    if (!dragging.current.length || dragging.current.includes(id)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = (event.clientY - rect.top) / rect.height
    const how = id === root.id ? 'child' : ratio < 0.28 ? 'before' : ratio > 0.72 ? 'after' : 'child'
    setDrop({ id, how })
  }
  let main = 0
  return (
    <div className="outline-view" ref={el}>
      <div className="outline-page">
        <header className="outline-meta">
          <span>
            <ListTree size={17} />
            {sheet.title}
          </span>
          <div>
            <Button icon={NotebookPen} size={15} active={notes} onClick={() => setNotes(!notes)}>
              备注
            </Button>
            <Button icon={ListCollapse} size={16} tip="只看主分支" onClick={() => e.collapseTo(1)} />
            <Button icon={ListTree} size={16} tip="全部展开" onClick={() => e.collapseTo(999)} />
          </div>
        </header>
        <div role="tree" aria-label="大纲列表">
          {rows.map(({ node: t, depth, group, index }) => {
            if (depth === 1) main = index
            const accent = design.colors.colors[main % design.colors.colors.length]
            const editing = s.editing?.id === t.id
            const selected = s.ids.includes(t.id)
            const folded = t.branch === 'folded'
            const note = noteOf(t)
            const action = drop?.id === t.id ? drop.how : ''
            const important = depth <= 1
            const match = s.search && (s.query || hasFilter(s.filters)) && matching(t, s.query, s.filters)
            return (
              <div
                key={t.id}
                ref={active === t.id ? activeRef : undefined}
                className={
                  'outline-row depth-' +
                  Math.min(2, depth) +
                  (selected ? ' selected' : '') +
                  (match ? ' hit' : '') +
                  ' ' +
                  action
                }
                role="treeitem"
                aria-label={t.title}
                aria-selected={selected}
                aria-level={depth + 1}
                style={{ paddingLeft: depth ? Math.min(480, 12 + (depth - 1) * 26) : 4 }}
                onClick={(ev) => {
                  if ((ev.target as HTMLElement).closest('textarea,button')) return
                  e.pick(t.id, { multi: ev.metaKey || ev.ctrlKey, range: ev.shiftKey })
                }}
                onDoubleClick={(ev) => {
                  if (!(ev.target as HTMLElement).closest('textarea,button')) e.startEdit(t.id)
                }}
                onDragOver={(ev) => dragOver(ev, t.id)}
                onDrop={(ev) => {
                  if (!dragging.current.length || !drop) return
                  ev.preventDefault()
                  e.move(dragging.current, drop.id, drop.how)
                  dragging.current = []
                  setDrop(undefined)
                }}
                onContextMenu={(ev) => {
                  if (editing) return
                  ev.preventDefault()
                  if (!selected) e.select([t.id])
                  e.patch({ menu: { x: ev.clientX, y: ev.clientY, id: t.id, kind: 'topic' } })
                }}
              >
                <div className="outline-line">
                  {depth > 0 && (
                    <button
                      title="拖动排序或更改层级"
                      className="drag-handle"
                      draggable={!s.readonly}
                      onDragStart={(ev) => {
                        dragging.current = selected ? s.ids : [t.id]
                        ev.dataTransfer.effectAllowed = 'move'
                        ev.dataTransfer.setData('application/x-zhitu-id', t.id)
                        if (!selected) e.select([t.id])
                      }}
                      onDragEnd={() => {
                        dragging.current = []
                        setDrop(undefined)
                      }}
                    >
                      <GripVertical size={15} />
                    </button>
                  )}
                  {depth > 0 &&
                    (children(t).length ? (
                      <button
                        className="outline-caret"
                        title={folded ? '展开' : '折叠'}
                        onClick={() => e.fold(t.id)}
                      >
                        {folded ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
                      </button>
                    ) : (
                      <span className="outline-bullet" style={{ color: accent }}>
                        •
                      </span>
                    ))}
                  {depth === 1 && <i style={{ background: accent }} />}
                  {group !== 'attached' && group !== 'root' && <span className="label">{groups[group]}</span>}
                  {editing ? (
                    <InlineEdit node={t} editing={s.editing!} />
                  ) : (
                    <RowTitle t={t} number={numbering.get(t.id)} />
                  )}
                  {!editing && (
                    <>
                      {folded && <small>{children(t).length} 项</small>}
                      {t.labels?.map((l, i) => (
                        <span className="label" key={i}>
                          {l}
                        </span>
                      ))}
                      {t.href && (
                        <Button
                          icon={t.href.startsWith('xap:') ? Paperclip : Link2}
                          size={15}
                          tip="打开链接"
                          onClick={() => openHref(t)}
                        />
                      )}
                      {t.zt?.task?.due && <small>{t.zt.task.due}</small>}
                      {note && !notes && (
                        <Button
                          icon={NotebookPen}
                          size={14}
                          tip="查看备注"
                          onClick={() => {
                            e.select([t.id])
                            e.panel('info')
                          }}
                        />
                      )}
                      {!s.readonly && (
                        <div className="outline-actions">
                          <Button
                            icon={Plus}
                            size={15}
                            tip="添加子主题"
                            onClick={() => {
                              e.select([t.id])
                              e.add('child')
                            }}
                          />
                          {!important && (
                            <Button
                              icon={Minus}
                              size={15}
                              tip="减少缩进"
                              onClick={() => {
                                e.select([t.id])
                                e.reorder('outdent')
                              }}
                            />
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
                {t.image && (
                  <button
                    className="outline-image"
                    onClick={() => {
                      e.select([t.id])
                      e.show('image')
                    }}
                  >
                    <img src={imageURL(t.image.src, s.doc.assets)} alt={t.title} />
                  </button>
                )}
                {notes && note && (
                  <button
                    className="outline-note"
                    onClick={() => {
                      e.select([t.id])
                      e.panel('info')
                    }}
                  >
                    {note}
                  </button>
                )}
              </div>
            )
          })}
        </div>
        {!s.readonly && (
          <Button
            icon={Plus}
            className="outline-add"
            onClick={() => {
              e.select([root.id])
              e.add('child')
            }}
          >
            添加分支
          </Button>
        )}
      </div>
    </div>
  )
}
