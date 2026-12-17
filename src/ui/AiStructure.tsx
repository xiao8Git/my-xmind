import { ArrowDown, ArrowUp } from 'lucide-react'
import { type Reference, type Context } from '../core/agent'
import { operations, type ProposalEdit } from '../io/proposals'
import { type Doc, noteOf } from '../core/model'
import { children, indexTree, pathTo } from '../core/tree'
import { designOf, lookFor } from '../core/design'
import { Button } from './common'

// Local-only context helps distinguish identical headings. This is built after
// generation so private details never get appended to a model request.
export function comparisonDetails(base: Doc, changes: ProposalEdit[]) {
  const refs = changes
    .filter((c) => c.op === 'merge' && c.target)
    .flatMap((c) => [c.target!, ...(c.members ?? [])])
  const details = new Map<
    string,
    {
      description: string
      style: { backgroundColor: string; color: string; fontWeight: number; fontStyle: string }
    }
  >()
  for (const sid of new Set(refs.map((r) => r.sid))) {
    const sheet = base.sheets.find((s) => s.id === sid)
    if (!sheet) continue
    const index = indexTree(sheet.rootTopic)
    const design = designOf(sheet)
    for (const ref of refs) {
      if (ref.sid !== sid) continue
      const entry = index.get(ref.tid)
      if (!entry) continue
      const node = entry.node
      const path = pathTo(index, node.id)
      const mainIndex = index.get(path[1]?.id)?.index ?? 0
      const look = lookFor(node, design, entry.depth, mainIndex, undefined, entry.group)
      const kids = children(node)
      const task = node.zt?.task
      const features = [
        kids.length
          ? kids
              .slice(0, 3)
              .map((c) => c.title.slice(0, 14))
              .join('、') + (kids.length > 3 ? '等 ' + kids.length + ' 项' : '')
          : '',
        noteOf(node).slice(0, 38),
        task?.owner,
        task?.due,
        node.labels?.slice(0, 2).join('、'),
        node.image ? '含图片' : '',
        node.href ? '含链接' : '',
      ].filter(Boolean)
      details.set(ref.tid, {
        description: features.join(' · ').replace(/\s+/g, ' '),
        style: {
          backgroundColor: look.fill === 'none' ? design.colors.background : look.fill,
          color: look.text,
          fontWeight: look.fontWeight,
          fontStyle: look.italic ? 'italic' : 'normal',
        },
      })
    }
  }
  return details
}

export function AiStructure({
  item,
  context,
  details,
  disabled,
  edit,
}: {
  item: ProposalEdit
  context: Context
  details: ReturnType<typeof comparisonDetails>
  disabled: boolean
  edit: (next: ProposalEdit) => void
}) {
  if (!item.target) return null
  const primary = item.target
  const members = item.members ?? []
  const all = [primary, ...members].sort((a, b) => a.n - b.n)
  const name = (r: Reference) => {
    const parent = r.parent ? context.refs[r.parent - 1] : undefined
    return '[' + r.n + '] ' + (parent?.title ? parent.title.slice(0, 30) + ' › ' : '') + (r.title || '未命名主题')
  }
  const summary = (r: Reference, verb: string) => {
    const detail = details.get(r.tid)
    return (
      <span className="ai-merge-summary">
        <small>{verb}</small> <b style={detail?.style}>{name(r)}</b>{' '}
        {detail?.description && <small>{detail.description}</small>}
      </span>
    )
  }
  const swap = (i: number, direction: 1 | -1) => {
    const next = [...members]
    next.splice(i + direction, 0, ...next.splice(i, 1))
    edit({ ...item, members: next })
  }
  const excluded = item.excluded ?? []
  return (
    <div className="ai-structure">
      <div className="ai-edit-label">
        <em>{operations[item.op]}</em>
        {item.op === 'merge' ? '选择保留的标题和样式' : name(primary)}
      </div>
      {item.op === 'move' && item.to && <div>整条分支移到「{name(item.to)}」下</div>}
      {item.op === 'order' &&
        members.map((r, i) => (
          <div className="ai-structure-row" key={r.n}>
            <small>{i + 1}</small>
            <span>{r.title}</span>
            <Button
              icon={ArrowUp}
              size={14}
              disabled={disabled || i === 0}
              tip={'上移 ' + r.title}
              onClick={() => swap(i, -1)}
            />
            <Button
              icon={ArrowDown}
              size={14}
              disabled={disabled || i === members.length - 1}
              tip={'下移 ' + r.title}
              onClick={() => swap(i, 1)}
            />
          </div>
        ))}
      {item.op === 'merge' && (
        <>
          <select
            aria-label="保留的主题"
            value={primary.n}
            disabled={disabled}
            onChange={(ev) => {
              const target = all.find((t) => t.n === Number(ev.target.value))!
              edit({
                ...item,
                target,
                members: all.filter((r) => r !== target),
                excluded: excluded.filter((n) => n !== target.n),
              })
            }}
          >
            {all.map((r) => (
              <option value={r.n} key={r.n}>
                {[name(r), details.get(r.tid)?.description].filter(Boolean).join(' · ')}
              </option>
            ))}
          </select>
          {summary(primary, '保留')}
          {members.length > 1 && <small>勾选要并入的主题</small>}
          {members.map((r) =>
            members.length === 1 ? (
              <div key={r.n}>{summary(r, '并入')}</div>
            ) : (
              <label className="ai-structure-row" key={r.n}>
                <input
                  type="checkbox"
                  disabled={disabled || (!excluded.includes(r.n) && excluded.length === members.length - 1)}
                  checked={!excluded.includes(r.n)}
                  onChange={(ev) =>
                    edit({
                      ...item,
                      excluded: ev.target.checked ? excluded.filter((n) => n !== r.n) : [...excluded, r.n],
                    })
                  }
                />
                {summary(r, '')}
              </label>
            ),
          )}
        </>
      )}
    </div>
  )
}
