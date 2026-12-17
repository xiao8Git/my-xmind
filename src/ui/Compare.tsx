import { useMemo, useState, useRef, type PointerEvent } from 'react'
import { Columns2, FileCheck2, Download, Minus, Plus, RotateCcw, LocateFixed, CheckCircle2 } from 'lucide-react'
import { editor as e, useSession } from '../core/editor'
import { type Doc, type Sheet, copy } from '../core/model'
import { indexTree } from '../core/tree'
import { compareDocuments, restoreAppearance, type Difference } from '../io/differences'
import { download } from '../io/bridge'
import { imageURL } from '../io/assets'
import { openOriginal } from '../io/xmind'
import { layout } from '../view/layout'
import { Drawing } from '../view/Drawing'
import { inflate, union, type Box } from '../view/measure'
import { Button, Dialog } from './common'

function compareSheet(sheet: Sheet | undefined) {
  return sheet && layout(sheet)
}
function Snapshot({
  doc,
  scene,
  box,
  image,
}: {
  doc: Doc
  scene: ReturnType<typeof compareSheet>
  box?: Box
  image?: string
}) {
  if (image) return <img draggable="false" alt="原文件内置预览" src={image} />
  if (!scene || !box) return <div className="compare-blank">此版本没有这张画布</div>
  if (scene.nodes.length > 3500)
    return <div className="compare-blank">画布较大，请在编辑器查看。下方保留文字对照。</div>
  return (
    <svg
      width="100%"
      height="100%"
      viewBox={[box.x, box.y, box.w, box.h].join(' ')}
      style={{ background: scene.background }}
    >
      <Drawing scene={scene} assets={doc.assets} />
    </svg>
  )
}
function Pair({
  original,
  current,
  embedded,
  sid,
}: {
  original: Doc
  current: Doc
  embedded?: string
  sid: string
}) {
  const left = original.sheets.find((s) => s.id === sid),
    right = current.sheets.find((s) => s.id === sid)
  const a = useMemo(() => compareSheet(left), [left])
  const b = useMemo(() => compareSheet(right), [right])
  const shared = a && b ? inflate(union([a.bounds, b.bounds]), 30) : undefined
  const [thumbnail, useThumbnail] = useState(!!embedded)
  const [camera, update] = useState({ k: 1, x: 0, y: 0 })
  const initial = useRef<{ x: number; y: number; left: number; top: number } | undefined>(undefined)
  const zoom = (k: number) => update((v) => ({ k, x: (v.x * k) / v.k, y: (v.y * k) / v.k }))
  const reset = () => update({ k: 1, x: 0, y: 0 })
  const start = (event: PointerEvent<HTMLDivElement>) => {
    initial.current = { x: event.clientX, y: event.clientY, left: camera.x, top: camera.y }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const point = initial.current
    if (point && event.currentTarget.hasPointerCapture(event.pointerId))
      update((v) => ({ ...v, x: point.left + event.clientX - point.x, y: point.top + event.clientY - point.y }))
  }
  return (
    <>
      <div className="compare-strip">
        {embedded ? (
          <div className="seg">
            <button
              className={thumbnail ? 'active' : ''}
              onClick={() => {
                useThumbnail(true)
                reset()
              }}
            >
              文件内置预览
            </button>
            <button
              className={!thumbnail ? 'active' : ''}
              onClick={() => {
                useThumbnail(false)
                reset()
              }}
            >
              原始布局
            </button>
          </div>
        ) : (
          <small>按文件中的主题和坐标还原</small>
        )}
        <div className="compare-zoom">
          <Button
            icon={Minus}
            size={15}
            tip="缩小两侧"
            disabled={camera.k <= 0.5}
            onClick={() => zoom(Math.max(0.5, camera.k / 1.4))}
          />
          <button aria-label="还原比例" onClick={reset}>
            {Math.round(camera.k * 100)}%
          </button>
          <Button
            icon={Plus}
            size={15}
            tip="放大两侧"
            disabled={camera.k >= 12}
            onClick={() => zoom(Math.min(12, camera.k * 1.4))}
          />
        </div>
      </div>
      <div className="compare-pair">
        {[a, b].map((scene, i) => (
          <section key={i}>
            <div>
              <b>{i ? '当前导图' : '打开时的原稿'}</b>
              <small>{scene?.nodes.length ?? 0} 个可见主题</small>
            </div>
            <div className="compare-stage" onPointerDown={start} onPointerMove={move} onDoubleClick={reset}>
              <div
                style={{ transform: 'translate(' + camera.x + 'px,' + camera.y + 'px) scale(' + camera.k + ')' }}
              >
                <Snapshot
                  scene={scene}
                  doc={i ? current : original}
                  image={!i && thumbnail ? embedded : undefined}
                  box={(!thumbnail && shared) || (scene ? inflate(scene.bounds, 30) : undefined)}
                />
              </div>
            </div>
          </section>
        ))}
      </div>
      <small>
        {thumbnail
          ? '左侧是文件随附的缩略图，可能未及时更新。切换到“原始布局”可用相同字体和比例对照。'
          : '两侧按相同比例显示。'}
        拖动可同步平移，双击复位。
      </small>
    </>
  )
}
export function Compare() {
  const { doc, sid, readonly } = useSession()
  const source = doc.original
  const result = useMemo(() => {
    if (!source) return
    try {
      const { doc: original, preview } = openOriginal(source, '原稿.xmind')
      return { original, thumbnail: preview ? imageURL('thumbnail', { thumbnail: preview }) : undefined }
    } catch {
      return
    }
  }, [source])
  const original = result?.original
  const comparison = useMemo(() => (original ? compareDocuments(original, doc) : undefined), [doc, original])
  const [sheetId, select] = useState(sid)
  const [limit, showMore] = useState(60)
  if (!original || !comparison || !source)
    return (
      <Dialog title="原稿对照">
        <div className="dialog-body">无法读取本机原稿。请从原始 .xmind 文件重新打开。</div>
      </Dialog>
    )
  const sheets = new Map([...original.sheets, ...doc.sheets].map((s) => [s.id, s.title]))
  const left = original.sheets.find((s) => s.id === sheetId)
  const right = doc.sheets.find((s) => s.id === sheetId)
  const previewSheet = original.sheets.find((s) => s.id === original.metadata?.activeSheetId) ?? original.sheets[0]
  const changes = comparison.diffs.filter((item) => item.sid === sheetId)
  const restore = () => {
    if (!left || !right) return
    e.confirm(
      '恢复这张画布的排版和样式？',
      '对照打开时的原稿，恢复相同编号的主题样式、手动坐标、折叠状态、图像大小和联系线弧度。保留文字修改和新增、删除、移动的分支。可以撤销。',
      '恢复排版',
      () => {
        e.change(
          (_, draft) => {
            const target = draft.sheets.find((s) => s.id === sheetId)
            if (!target) return false
            for (const key of ['theme', 'style', 'zt', 'topicPositioning'] as const) {
              if (left[key] === undefined) delete target[key]
              else Object.assign(target, { [key]: copy(left[key]) })
            }
            const old = indexTree(left.rootTopic)
            for (const { node } of indexTree(target.rootTopic).values()) {
              const source = old.get(node.id)?.node
              if (source) restoreAppearance(node, source)
            }
            const relations = new Map(left.relationships?.map((r) => [r.id, r]))
            for (const rel of target.relationships ?? []) {
              const old = relations.get(rel.id)
              if (!old) continue
              if (old.style) rel.style = copy(old.style)
              else delete rel.style
              if (old.controlPoints) rel.controlPoints = copy(old.controlPoints)
              else delete rel.controlPoints
            }
          },
          { fit: true },
        )
        if (e.get().sid !== sheetId) e.switchSheet(sheetId)
        e.notify('已恢复原稿排版，可撤销')
      },
    )
  }
  const locate = (item: Difference) => {
    e.show(null)
    e.patch({ view: 'map', filters: undefined, search: false, focus: undefined })
    e.jump(item.tid, item.sid)
  }
  return (
    <Dialog title="原稿对照" width={1000} className="compare-dialog">
      <div className="dialog-body">
        <div className="compare-strip">
          <div className="original-counter">
            <Columns2 size={16} />
            <strong>{original.source === 'classic' ? 'XMind 8 · XML' : 'Xmind · JSON'}</strong>
            <span>
              {comparison.diffs.length} 处改动 · {comparison.resources.length} 个资源变动
            </span>
          </div>
          <select
            value={sheetId}
            aria-label="对照画布"
            onChange={(ev) => {
              select(ev.target.value)
              showMore(60)
            }}
          >
            {[...sheets].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <Pair
          key={sheetId}
          original={original}
          current={doc}
          sid={sheetId}
          embedded={previewSheet.id === sheetId ? result?.thumbnail : undefined}
        />
        <section className="compare-list">
          {!changes.length ? (
            <div className="compare-match">
              <CheckCircle2 size={16} />
              这张画布的主题、布局和样式没有变化
            </div>
          ) : (
            <>
              {changes.slice(0, limit).map((item, i) => (
                <button className="compare-change" key={i} onClick={() => locate(item)} disabled={!item.canLocate}>
                  <small>{item.reasons.join('、')}</small>
                  <span>
                    {item.before && item.before !== item.title && <del>{item.before}</del>}
                    {item.title}
                  </span>
                  {item.canLocate && <LocateFixed size={15} />}
                </button>
              ))}
              {changes.length > limit && (
                <button className="text-btn" onClick={() => showMore(limit + 100)}>
                  查看更多改动
                </button>
              )}
            </>
          )}
          {!!comparison.resources.length && (
            <small>资源变动 · {comparison.resources.slice(0, 10).join('、')}</small>
          )}
        </section>
      </div>
      <footer className="dialog-actions">
        <Button
          icon={Download}
          className="outline"
          onClick={() => void download(doc.name + '-原稿.xmind', source).catch(e.error)}
        >
          另存原稿
        </Button>
        {!readonly && (
          <Button
            icon={RotateCcw}
            className="outline"
            disabled={!changes.length || !left || !right}
            onClick={restore}
          >
            恢复本页排版
          </Button>
        )}
        <Button icon={FileCheck2} className="primary" onClick={() => e.show('compatibility')}>
          检查保存结果
        </Button>
      </footer>
    </Dialog>
  )
}
