import { useMemo, useState } from 'react'
import { CheckCircle2, ChevronRight, FileCheck2, FileDown, LoaderCircle, TriangleAlert } from 'lucide-react'
import { editor as e, getSheet, useSession } from '../core/editor'
import type { Doc } from '../core/model'
import { checkedArchive, inspectBook, type Issue } from '../io/compatibility'
import { thumbnail } from '../io/render'
import { download } from '../io/bridge'
import { Button, Dialog, Toggle } from './common'
import { modernTaskCopy } from '../io/taskCompatibility'

interface Checked {
  normalized: boolean
  doc: Doc
  sid: string
  classic: boolean
  bytes: Uint8Array
  count: number
  identical: boolean
  warnings: string[]
}
function size(n: number) {
  return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB'
}
export function Compatibility() {
  const s = useSession(),
    { doc, sid } = s
  const [classic, select] = useState(doc.source === 'classic')
  const sameVersion = (doc.source === 'classic') === classic
  const [busy, working] = useState(false)
  const [error, message] = useState('')
  const [last, remember] = useState<Checked>()
  const [adjust, setAdjust] = useState(false)
  const { totals, extras, issues, issueCount, taskVariants } = useMemo(() => inspectBook(doc), [doc])
  const normalized = adjust && !classic && !!taskVariants
  const result =
    last?.doc === doc && last.sid === sid && last.classic === classic && last.normalized === normalized
      ? last
      : undefined
  const stats = [
    ['画布', totals.sheets],
    ['主题', totals.topics],
    ['图片', totals.images],
    ['附件及语音', totals.files],
    ['链接', totals.links],
    ['联系线', totals.relations],
  ]
  const locate = (item: Issue) => {
    e.show(null)
    e.patch({ view: 'map', search: false, filters: undefined })
    e.jump(item.tid, item.sid)
  }
  async function verify() {
    working(true)
    message('')
    try {
      const source = normalized ? modernTaskCopy(doc).doc : doc
      const active =
        source.original && sameVersion
          ? (source.sheets.find((s) => s.id === source.metadata?.activeSheetId) ?? source.sheets[0])
          : (source.sheets.find((sh) => sh.id === sid) ?? getSheet(s))
      const image = await thumbnail(active, source.assets)
      const archive = checkedArchive(source, classic, sid, image)
      remember({ ...archive, classic, normalized, doc, sid })
    } catch (error) {
      message(error instanceof Error ? error.message : '写入校验失败，请保留原文件。')
    } finally {
      working(false)
    }
  }
  async function save() {
    if (!result) return
    working(true)
    try {
      const saved = await download(
        doc.name + (classic ? '-XMind8' : normalized ? '-任务适配' : '') + '-副本.xmind',
        result.bytes,
      )
      if (saved && e.get().doc === doc) {
        e.notify('已导出 ' + saved.name)
        if (e.get().modal === 'compatibility') e.show(null)
      }
    } catch (error) {
      e.error(error)
    } finally {
      working(false)
    }
  }
  return (
    <Dialog title="Xmind 文件检查" width={570}>
      <div className="dialog-body check-book">
        <div className="seg">
          {[false, true].map((c) => (
            <button
              key={String(c)}
              disabled={busy}
              className={c === classic ? 'active' : ''}
              onClick={() => {
                select(c)
                message('')
              }}
            >
              {c ? 'XMind 8 · XML' : '新版 Xmind · JSON'}
            </button>
          ))}
        </div>
        {doc.original && (
          <div className="original-format">
            <span>{sameVersion ? '沿用原文件版本 · 检查内容、排版和样式' : '跨版本转换 · 建议另存副本'}</span>
            <button className="text-btn" onClick={() => e.show('compare')}>
              对照原稿
            </button>
          </div>
        )}
        <div className="book-stats">
          {stats.map(([label, value]) => (
            <div key={label}>
              <strong>{value}</strong>
              <small>{label}</small>
            </div>
          ))}
        </div>
        {!classic && taskVariants > 0 && (
          <section className="check-task-variants">
            <Toggle
              checked={normalized}
              change={(val) => {
                setAdjust(val)
                message('')
              }}
              disabled={busy}
              label="在副本中适配新版 Xmind 任务"
            />
            <small>
              发现 {taskVariants} 项任务使用其他日期或进度格式。新版 Xmind 可能不显示日期或把部分进度显示为 100%。
              {normalized
                ? '副本会按本机日期写入毫秒时间和小数进度，任务卡片尺寸可能变化。'
                : '默认保留原写法。打开此项只会影响本次另存的副本。'}
            </small>
          </section>
        )}
        {issueCount ? (
          <section>
            <h3>
              <TriangleAlert size={16} />有 {issueCount} 处需要核对，点击可定位
            </h3>
            <div className="book-issues">
              {issues.map((item, i) => (
                <button key={i} onClick={() => locate(item)}>
                  <span>
                    <b>
                      {item.sheet} · {item.title}
                    </b>
                    <small>{item.detail}</small>
                  </span>
                  <ChevronRight size={15} />
                </button>
              ))}
              {issueCount > issues.length && <small>仅列出前 {issues.length} 处，修复后可再次检查。</small>}
            </div>
          </section>
        ) : (
          <h3 className="check-ok">
            <CheckCircle2 size={17} />
            未发现缺失的资源、内部链接目标或联系线端点
          </h3>
        )}
        <small>
          检查整份导图，不会访问外部网址。
          {!sameVersion
            ? '跨版本转换可能简化富文本、主题风格或任务字段。'
            : '校验以文件数据为准，缺少字体时可能发生替换。'}
          {extras.length ? '其他软件可能无法还原' + extras.join('、') + '。' : ''}
        </small>
        {result ? (
          <div role="status" className="check-result">
            <h3 className="check-ok">
              <FileCheck2 size={17} />
              {result.identical
                ? '与原文件逐字节一致'
                : result.warnings.length
                  ? '内容校验通过，排版有差异'
                  : '写入和重新读取校验通过'}{' '}
              · {size(result.bytes.length)}
            </h3>
            <p>
              已比对画布、主题层级、标题、备注、链接、任务与联系线
              {sameVersion ? '，并检查主题风格、坐标、宽度和控制点' : ''}
              {result.count ? '，逐字节核对了 ' + result.count + ' 个资源文件' : ''}。
              {issueCount ? '上方问题仍需手动处理。' : ''}
              {result.warnings.slice(0, 5).map((x) => (
                <span key={x} className="danger">
                  {x}。
                </span>
              ))}
            </p>
          </div>
        ) : (
          <p className={error ? 'danger' : 'check-description'} role="status">
            {error || '点击校验后，枝图会在内存中生成一个 .xmind 副本，再重新打开并比对数据。原文件不会改变。'}
          </p>
        )}
      </div>
      <footer className="dialog-actions">
        <Button className="outline" onClick={() => e.show(null)}>
          关闭
        </Button>
        <Button
          className="primary"
          icon={busy ? LoaderCircle : result ? FileDown : FileCheck2}
          size={16}
          disabled={busy}
          onClick={result ? save : verify}
        >
          {busy ? '处理中…' : result ? '另存已校验的副本' : '校验写入和读取'}
        </Button>
      </footer>
    </Dialog>
  )
}
