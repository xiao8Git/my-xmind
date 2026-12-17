import { useMemo, useState, useRef, type PointerEvent } from 'react'
import {
  Check,
  BookOpen,
  CalendarRange,
  ChevronRight,
  Copy,
  Download,
  FileText,
  ListChecks,
  Minus,
  Network,
  Plus,
  RotateCcw,
  LocateFixed,
  X,
} from 'lucide-react'
import { editor as e, useSession } from '../core/editor'
import { type TaskDraft, taskMarkdown } from '../core/taskDraft'
import { AiTaskUpdate, useOriginalTasks } from './AiTaskUpdate'
import { AiStructure, comparisonDetails } from './AiStructure'
import { structural } from '../core/restructure'
import { AiTasks } from './AiTasks'
import { type Context, type AgentMode, citations, titleMode } from '../core/agent'
import { type Doc, type Sheet, type Structure, structures } from '../core/model'
import { indexTree } from '../core/tree'
import { themes } from '../core/design'
import {
  type Proposal,
  type ApplyAs,
  type Destination,
  prepare,
  standalonePreview,
  operations,
  reviewedChanges,
  proposalTree,
  proposalText,
} from '../io/proposals'
import { checkedArchive } from '../io/compatibility'
import { thumbnail } from '../io/render'
import { copyText, download } from '../io/bridge'
import type { SketchImage } from './SketchPad'
import { sketchDirection } from '../core/sketchMap'
import { Drawing } from '../view/Drawing'
import { layout } from '../view/layout'
import { inflate } from '../view/measure'
import { writingView, WritingPreview, WritingActions } from './AiWriting'
import { Button } from './common'

export interface Review {
  base: Doc
  context: Context
  mode: AgentMode
  material: string
  dest: Destination
  proposal: Proposal
  where: ApplyAs
  skip: number[]
  structure: Structure
  theme: string
  keep: boolean
  asCopy?: boolean
  avoidOverlaps?: boolean
  videoURL?: string
  omitVideoLinks?: boolean
  template?: number
  picture?: SketchImage
  keepSketch?: boolean
  keepPicture?: boolean
  omitDetails?: boolean
  omitMedia?: boolean
  taskEdits?: TaskDraft[]
  gantt?: boolean
}
export function Graph({ doc, sid }: { doc: Doc; sid: string }) {
  const [page, select] = useState(sid)
  const sheet = doc.sheets.find((sh) => sh.id === page) ?? doc.sheets.find((sh) => sh.id === sid) ?? doc.sheets[0]
  return (
    <div className="ai-graph">
      {doc.sheets.length > 1 && (
        <select
          className="ai-view-page"
          aria-label="预览画布"
          value={sheet.id}
          onChange={(ev) => select(ev.target.value)}
        >
          {doc.sheets.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>
      )}
      <Scene key={sheet.id} doc={doc} sheet={sheet} />
    </div>
  )
}
function Scene({ doc, sheet }: { doc: Doc; sheet: Sheet }) {
  const scene = useMemo(() => (indexTree(sheet.rootTopic, true).size <= 2500 ? layout(sheet) : undefined), [sheet])
  const [camera, set] = useState({ x: 0, y: 0, k: 1 })
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const point = drag.current
    if (point && event.currentTarget.hasPointerCapture(event.pointerId)) {
      set((v) => ({ ...v, x: point.left + event.clientX - point.x, y: point.top + event.clientY - point.y }))
    }
  }
  const reset = () => set({ x: 0, y: 0, k: 1 })
  const zoom = (scale: number) =>
    set((v) => {
      const k = Math.min(16, Math.max(0.5, v.k * scale))
      return { x: (v.x * k) / v.k, y: (v.y * k) / v.k, k }
    })
  if (!scene) return <small>画布较大，请用清单审阅本次修改。</small>
  const box = inflate(scene.bounds, 28)
  return (
    <>
      <div
        className="ai-stage"
        style={{ background: scene.background }}
        onDoubleClick={reset}
        onPointerMove={move}
        onPointerDown={(event) => {
          drag.current = { x: event.clientX, y: event.clientY, left: camera.x, top: camera.y }
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
      >
        <svg
          width="100%"
          height="100%"
          viewBox={[box.x, box.y, box.w, box.h].join(' ')}
          style={{ transform: 'translate(' + camera.x + 'px,' + camera.y + 'px) scale(' + camera.k + ')' }}
          role="img"
          aria-label="应用后的导图预览"
        >
          <Drawing scene={scene} assets={doc.assets} />
        </svg>
      </div>
      <div className="ai-zoom">
        <Button size={14} icon={Minus} tip="缩小预览" disabled={camera.k <= 0.5} onClick={() => zoom(1 / 1.35)} />
        <button onClick={reset} title="适应预览">
          {Math.round(camera.k * 100)}%
        </button>
        <Button size={14} icon={Plus} tip="放大预览" disabled={camera.k >= 16} onClick={() => zoom(1.35)} />
        <span>{scene.nodes.length} 个可见主题</span>
      </div>
    </>
  )
}
export function makeReview(
  base: Doc,
  dest: Destination,
  mode: AgentMode,
  context: Context,
  proposal: Proposal,
  material: string,
): Review {
  const where =
    proposal.kind === 'changes'
      ? 'changes'
      : proposal.kind === 'tree'
        ? mode === 'map'
          ? 'sheet'
          : 'children'
        : 'note'
  return {
    base,
    dest,
    mode,
    context,
    material,
    proposal,
    where,
    skip: [],
    structure: 'mind',
    theme: 'aurora',
    keep: false,
  }
}
export function applyReview(base: Doc, next: ReturnType<typeof prepare>) {
  if (e.get().doc !== base) throw new Error('生成后导图已发生变化，请重新生成。')
  if (
    !e.change(
      (_, doc) => {
        doc.sheets = next.doc.sheets
        doc.assets = next.doc.assets
      },
      { ids: next.ids, sid: next.sid, fit: true },
    )
  )
    return false
  e.patch({
    view: 'map',
    focus: undefined,
    modal: null,
    search: false,
    filters: undefined,
    menu: undefined,
    reveal: { kind: 'fit' },
  })
  e.notify(next.message + '，可撤销')
  return true
}
const destinations: Record<ApplyAs, string> = {
  cards: '添加头脑风暴便签',
  sheet: '生成新画布',
  children: '插入为子主题',
  siblings: '插入为同级主题',
  note: '追加到备注',
  changes: '应用所选修改',
}
const warn = (err: unknown) => (err instanceof Error ? err.message : '未能生成预览。')
export function AiResult({
  review,
  change,
  close,
  busy,
  studio,
  continueWith,
}: {
  review: Review
  change: (patch: Partial<Review>) => void
  close: () => void
  busy: boolean
  studio: boolean
  continueWith: (text: string) => void
}) {
  const s = useSession()
  const {
    base,
    dest,
    mode,
    context,
    proposal,
    where,
    skip,
    structure,
    theme,
    keep,
    material,
    picture,
    keepPicture,
    template,
  } = review
  const { kind, answer, changes, warnings } = proposal
  const unchanged =
    kind === 'text' &&
    (titleMode(mode) || mode === 'organize' || mode === 'merge' || mode === 'relate' || mode === 'update')
  const writing = useMemo(
    () =>
      kind === 'text' && !unchanged
        ? writingView(answer, context.scope === 'none' ? '' : dest.title, mode === 'speech')
        : undefined,
    [kind, answer, context.scope, dest.title, mode, unchanged],
  )
  const isWork = mode === 'tasks' || mode === 'plan'
  const initial = useMemo(() => {
    if (kind !== 'tree') return
    try {
      return proposalTree(answer, mode, dest.title)
    } catch {
      return
    }
  }, [kind, answer, mode, dest.title])
  const fields = review.taskEdits ?? initial?.fields
  const edited = useMemo(() => {
    if (!review.taskEdits || !initial) return initial
    try {
      return proposalTree(answer, mode, dest.title, review.taskEdits)
    } catch {
      return
    }
  }, [initial, answer, mode, dest.title, review.taskEdits])
  const editedText = initial && review.taskEdits ? taskMarkdown(initial.root, review.taskEdits) : answer
  const [tab, select] = useState<'graph' | 'list' | 'text' | 'page' | 'tasks'>(
    fields ? 'tasks' : kind === 'tree' ? 'graph' : kind === 'changes' ? 'list' : writing ? 'page' : 'text',
  )
  const [exporting, saving] = useState(false)
  const stale = s.doc !== base
  const originalTasks = useOriginalTasks(base, changes)
  const updatesTasks = where === 'changes' && changes.some((c, i) => c.op === 'task' && !skip.includes(i))
  const details = useMemo(() => comparisonDetails(base, changes), [base, changes])
  const siblings = useMemo(() => {
    const sheet = base.sheets.find((sh) => sh.id === dest.sid)
    return sheet && indexTree(sheet.rootTopic).get(dest.tid)?.group === 'attached'
  }, [base, dest])
  const selected = useMemo(
    () => ({
      ...proposal,
      answer: where === 'note' ? editedText : proposal.answer,
      changes: reviewedChanges(changes, skip),
    }),
    [proposal, skip, where, editedText],
  )
  const originalDirection = useMemo(() => {
    if (kind !== 'tree' || !picture?.sketch || mode !== 'map') return
    try {
      return sketchDirection(proposalTree(answer, mode, dest.title).root, picture.sketch)
    } catch {
      return
    }
  }, [kind, answer, mode, dest.title, picture])
  const followSketch = !!originalDirection && (review.keepSketch ?? !template)
  const preview = useMemo(() => {
    if (unchanged) return {}
    try {
      return {
        value: prepare(base, dest, mode, selected, where, {
          structure: followSketch && originalDirection ? originalDirection : structure,
          theme,
          template,
          tasks: review.taskEdits,
          asCopy: review.asCopy,
          avoidOverlaps: review.avoidOverlaps,
          videoURL: review.omitVideoLinks ? undefined : review.videoURL,
          omitDetails: review.omitDetails,
          omitMedia: review.omitMedia,
          sketch: followSketch ? picture?.sketch : undefined,
          omit: skip,
          keepMaterial: keep ? material : undefined,
          cover: keepPicture ? picture : undefined,
        }),
      }
    } catch (err) {
      return { error: warn(err) }
    }
  }, [
    base,
    dest,
    mode,
    selected,
    where,
    structure,
    theme,
    skip,
    material,
    keep,
    picture,
    keepPicture,
    template,
    followSketch,
    originalDirection,
    unchanged,
    review.taskEdits,
    review.asCopy,
    review.avoidOverlaps,
    review.omitVideoLinks,
    review.videoURL,
    review.omitDetails,
    review.omitMedia,
  ])
  const out = preview.value
  const copyRequired = mode === 'adapt' || !!proposal.copyOnly
  const copying = where === 'changes' && (copyRequired || review.asCopy)
  const single = where === 'sheet' || (copying && out?.doc.sheets.length === base.sheets.length + 1)
  async function saveSheet() {
    if (!out || exporting || !single) return
    saving(true)
    try {
      const doc = standalonePreview(out)
      const cover = await thumbnail(doc.sheets[0], doc.assets)
      const file = checkedArchive(doc, false, doc.sheets[0].id, cover)
      const saved = await download(doc.name + '.xmind', file.bytes)
      if (saved) e.notify('已单独保存 ' + saved.name)
    } catch (error) {
      e.error(error)
    } finally {
      saving(false)
    }
  }
  const branches = (edited ?? initial)?.nodes ?? []
  const refs = citations(answer, context)
  const slots = kind === 'changes' ? changes : branches
  const toggle = (i: number) => change({ skip: skip.includes(i) ? skip.filter((n) => n !== i) : [...skip, i] })
  const canGraph = where !== 'note' && !!out
  const canList = kind === 'changes' || (kind === 'tree' && where !== 'note')
  const active =
    (tab === 'tasks' && !fields) || (tab === 'graph' && !canGraph) || (tab === 'list' && !canList)
      ? kind === 'changes'
        ? 'list'
        : 'text'
      : tab
  const apply = () => {
    if (!out || s.readonly || busy || stale) return
    try {
      if (applyReview(base, out)) {
        close()
        if (where === 'cards') e.show('ideas')
        if (review.gantt && (fields || updatesTasks) && where !== 'note') e.patch({ view: 'gantt' })
      }
    } catch (err) {
      e.error(err)
    }
  }
  const text = proposalText({ ...selected, answer: editedText })
  if (unchanged)
    return (
      <div className="ai-result">
        <div className="ai-result-header">
          <b>审阅结果</b>
          <div className="ai-result-tools">
            <Button icon={X} tip="关闭结果" onClick={close} />
          </div>
        </div>
        <p className="ai-message">{answer}</p>
        {warnings.length > 0 && <small className="ai-notice">{warnings.join(' ')}</small>}
      </div>
    )
  return (
    <div className="ai-result">
      <div className="ai-result-header">
        <b>审阅结果</b>
        <div className="ai-tabs">
          {fields && (
            <Button icon={CalendarRange} active={active === 'tasks'} onClick={() => select('tasks')} size={14}>
              任务
            </Button>
          )}
          {writing && (
            <Button icon={BookOpen} active={active === 'page'} onClick={() => select('page')} size={14}>
              {mode === 'speech' ? '演示' : '阅读'}
            </Button>
          )}
          {canGraph && (
            <Button icon={Network} active={active === 'graph'} onClick={() => select('graph')} size={14}>
              导图
            </Button>
          )}
          {canList && (
            <Button icon={ListChecks} active={active === 'list'} onClick={() => select('list')} size={14}>
              {kind === 'changes' ? '修改' : '分支'}
            </Button>
          )}
          {kind !== 'changes' && (
            <Button icon={FileText} active={active === 'text'} onClick={() => select('text')} size={14}>
              编辑
            </Button>
          )}
        </div>
        <div className="ai-result-tools">
          <Button
            size={15}
            icon={Copy}
            tip="复制结果"
            onClick={() =>
              void copyText(text)
                .then(() => e.notify('已复制结果'))
                .catch(e.error)
            }
          />
          {studio && (
            <Button
              size={15}
              icon={Download}
              tip="导出结果为 Markdown"
              onClick={() =>
                void download(
                  dest.title.slice(0, 36) + '-AI.md',
                  new TextEncoder().encode(text),
                  'text/markdown',
                ).catch(e.error)
              }
            />
          )}
          <Button size={15} icon={X} tip="丢弃预览" onClick={close} disabled={busy} />
        </div>
      </div>
      {warnings.length > 0 && <small className="ai-notice">{warnings.join(' ')}</small>}
      <div className={'ai-output ai-output-' + active}>
        {active === 'tasks' && fields && (
          <AiTasks
            fields={fields}
            change={(taskEdits) => change({ taskEdits })}
            nodes={branches}
            skip={skip}
            tree={edited}
          />
        )}
        {active === 'page' && writing && <WritingPreview value={writing} />}
        {active === 'graph' && out && <Graph doc={out.doc} sid={out.sid} />}
        {active === 'list' && (
          <>
            {kind === 'changes' && answer && <p className="ai-message">{answer}</p>}
            <div className="ai-list-head">
              <span>
                已选 {kind === 'changes' ? selected.changes.length : slots.length - skip.length} / {slots.length}{' '}
                项
              </span>
              <button
                className="text-btn"
                onClick={() => change({ skip: skip.length ? [] : slots.map((_, i) => i) })}
              >
                {skip.length ? '全选' : '全不选'}
              </button>
            </div>
            {kind === 'changes'
              ? changes.map((item, i) => (
                  <div className={'ai-edit-row' + (skip.includes(i) ? ' muted' : '')} key={i}>
                    <input
                      type="checkbox"
                      aria-label={'采纳第 ' + (i + 1) + ' 项'}
                      checked={!skip.includes(i)}
                      onChange={() => toggle(i)}
                    />
                    {item.op === 'task' ? (
                      <AiTaskUpdate
                        item={item}
                        original={originalTasks.get(item.target!.n)}
                        disabled={skip.includes(i)}
                        edit={(next) =>
                          change({
                            proposal: { ...proposal, changes: changes.map((c, j) => (i === j ? next : c)) },
                          })
                        }
                      />
                    ) : structural(item.op) ? (
                      <AiStructure
                        item={item}
                        details={details}
                        context={context}
                        disabled={skip.includes(i)}
                        edit={(next) =>
                          change({
                            proposal: { ...proposal, changes: changes.map((c, j) => (i === j ? next : c)) },
                          })
                        }
                      />
                    ) : (
                      <div>
                        <div className="ai-edit-label">
                          <em>{operations[item.op]}</em>
                          <span>{item.members?.map((m) => m.title).join('、') ?? item.target?.title}</span>
                          {item.to && (
                            <>
                              <ChevronRight size={14} />
                              <span>{item.to.title}</span>
                            </>
                          )}
                        </div>
                        <textarea
                          rows={
                            item.op === 'append' || item.op === 'map'
                              ? 5
                              : item.op === 'note' || item.text.length > 40
                                ? 3
                                : 1
                          }
                          aria-label={'修改建议 ' + (i + 1)}
                          value={item.text}
                          disabled={skip.includes(i)}
                          onChange={(ev) =>
                            change({
                              proposal: {
                                ...proposal,
                                changes: changes.map((c, j) => (i === j ? { ...c, text: ev.target.value } : c)),
                              },
                            })
                          }
                        />
                      </div>
                    )}
                  </div>
                ))
              : branches.map((node, i) => (
                  <label key={i} className={'ai-edit-row' + (skip.includes(i) ? ' muted' : '')}>
                    <input
                      type="checkbox"
                      aria-label={'采纳 ' + node.title}
                      checked={!skip.includes(i)}
                      onChange={() => toggle(i)}
                    />
                    <div>
                      <b>{node.title}</b>
                      <small>
                        {node.children?.attached?.map((c) => c.title).join(' · ') ||
                          [node.zt?.task?.owner, node.zt?.task?.due].filter(Boolean).join(' · ')}
                      </small>
                    </div>
                  </label>
                ))}
          </>
        )}
        {active === 'text' && (
          <textarea
            aria-label="助手结果"
            spellCheck={false}
            value={editedText}
            rows={10}
            onChange={(ev) =>
              change({ skip: [], taskEdits: undefined, proposal: { ...proposal, answer: ev.target.value } })
            }
          />
        )}
      </div>
      {!!refs.length && (
        <div className="ai-references">
          {refs.map((r) => (
            <button
              key={r.n}
              title={r.title}
              disabled={stale}
              onClick={() => {
                e.show(null)
                e.patch({ view: 'map' })
                e.jump(r.tid, r.sid)
                e.panel('ai')
              }}
            >
              <LocateFixed size={13} />[{r.n}] {r.title.slice(0, 22)}
            </button>
          ))}
        </div>
      )}
      <div className="ai-output-footer">
        {writing && (
          <WritingActions value={writing} text={answer} title={context.scope === 'none' ? '' : dest.title} />
        )}
        {where === 'changes' && !copyRequired && changes.some((c) => c.target) && (
          <label className="ai-task-switch">
            <input
              type="checkbox"
              checked={!!review.asCopy}
              onChange={(ev) => change({ asCopy: ev.target.checked })}
            />
            在副本中应用，保留原画布
          </label>
        )}
        {copying && !!out?.autoPaths && (
          <label className="ai-task-switch">
            <input
              type="checkbox"
              checked={review.avoidOverlaps !== false}
              onChange={(ev) => change({ avoidOverlaps: ev.target.checked })}
            />
            让副本中 {out.autoPaths} 条自动联系线避开分支
          </label>
        )}
        {mode === 'adapt' && where === 'changes' && (
          <div className="ai-sheet-options">
            <label>
              <input
                type="checkbox"
                checked={!review.omitDetails}
                onChange={(ev) => change({ omitDetails: !ev.target.checked })}
              />
              保留备注、评论、标签和任务
            </label>
            <label>
              <input
                type="checkbox"
                checked={!review.omitMedia}
                onChange={(ev) => change({ omitMedia: !ev.target.checked })}
              />
              保留图片、公式、链接和附件
            </label>
          </div>
        )}
        {where === 'sheet' && (
          <div className="ai-sheet-options">
            <select
              aria-label="生成结构"
              value={followSketch ? originalDirection : structure}
              onChange={(ev) => change({ structure: ev.target.value as Structure, keepSketch: false })}
            >
              {Object.entries(structures).map(([k, [label]]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            <select
              aria-label="生成主题配色"
              disabled={followSketch}
              value={theme}
              onChange={(ev) => change({ theme: ev.target.value })}
            >
              {themes.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.title}
                </option>
              ))}
            </select>
            {originalDirection && (
              <label>
                <input
                  type="checkbox"
                  checked={followSketch}
                  onChange={(ev) => change({ keepSketch: ev.target.checked })}
                />
                沿用草图位置与颜色
              </label>
            )}
            {picture && (
              <label>
                <input
                  type="checkbox"
                  checked={!!keepPicture}
                  onChange={(ev) => change({ keepPicture: ev.target.checked })}
                />
                首张图片插入中心主题
              </label>
            )}
            {material.trim() && (
              <label>
                <input type="checkbox" checked={keep} onChange={(ev) => change({ keep: ev.target.checked })} />
                原文存入中心备注
              </label>
            )}
          </div>
        )}
        {review.videoURL && where !== 'note' && (
          <label className="ai-task-switch" title={review.videoURL}>
            <input
              type="checkbox"
              checked={!review.omitVideoLinks}
              onChange={(ev) => change({ omitVideoLinks: !ev.target.checked })}
            />
            按章节时间添加 YouTube 跳转链接
          </label>
        )}
        {((isWork && where !== 'note' && fields) || updatesTasks) && (
          <label className="ai-task-switch">
            <input
              type="checkbox"
              checked={!!review.gantt}
              onChange={(ev) => change({ gantt: ev.target.checked })}
            />
            应用后打开甘特图
          </label>
        )}
        {preview.error && (
          <small className="danger" role="alert">
            {preview.error}
          </small>
        )}
        {stale ? (
          <small className="danger">导图已变化，旧预览只能复制。请重新生成。</small>
        ) : s.readonly ? (
          <small>当前为只读，可以复制或导出结果。</small>
        ) : (
          <small>
            {mode === 'adapt' && where === 'changes'
              ? '在当前画布的副本中填写 ' + selected.changes.length + ' 个标题'
              : copying
                ? '仅在副本中应用 ' + selected.changes.length + ' 项，原画布不变'
                : where === 'changes'
                  ? '仅应用勾选的 ' + selected.changes.length + ' 项'
                  : where === 'cards'
                    ? '逐项生成便签，下级内容保留在备注中'
                    : where === 'sheet'
                      ? '新画布会加入当前文件'
                      : '将应用到「' + (dest.title.slice(0, 36) || '未命名主题') + '」'}
            ，应用后可撤销。
          </small>
        )}
        <div className="ai-apply">
          {kind !== 'changes' ? (
            <select
              aria-label="应用方式"
              value={where}
              onChange={(ev) => {
                const where = ev.target.value as ApplyAs
                change({ where, ...(where === 'note' ? { skip: [] } : {}) })
                if (where === 'note') select('text')
                else if (kind === 'tree' || active === 'text') select('graph')
              }}
            >
              {(['sheet', 'children', 'siblings', 'cards', 'note'] as ApplyAs[])
                .filter((k) => (k === 'cards' ? mode === 'ideas' : k !== 'siblings' || siblings))
                .map((k) => (
                  <option key={k} value={k}>
                    {destinations[k]}
                  </option>
                ))}
            </select>
          ) : (
            <span className="grow" />
          )}
          {single && (
            <Button
              className="outline"
              icon={Download}
              size={14}
              disabled={busy || !out || exporting}
              tip="只导出生成的画布及其资源，不含其他画布和跨画布跳转"
              onClick={() => void saveSheet()}
            >
              {exporting ? '正在校验…' : '单独存为 .xmind'}
            </Button>
          )}
          {kind !== 'tree' && mode !== 'adapt' && (
            <Button
              className="outline"
              icon={RotateCcw}
              size={14}
              tip="用结果继续生成导图"
              onClick={() => continueWith(text)}
              disabled={busy}
            >
              再成图
            </Button>
          )}
          <Button
            icon={Check}
            size={16}
            className="primary"
            disabled={busy || !out || stale || s.readonly}
            onClick={apply}
          >
            {kind === 'changes' ? (copying ? '生成副本' : '应用修改') : '应用'}
          </Button>
        </div>
      </div>
    </div>
  )
}
