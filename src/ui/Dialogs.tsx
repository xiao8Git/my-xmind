import { version } from '../../package.json'
import { UpdatesDialog } from './Updates'
import { VideoDialog } from './VideoDialog'
import { mapVideo } from '../core/video'
import { Manual } from './Manual'
import { Compatibility } from './Compatibility'
import { Compare } from './Compare'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  BookTemplate,
  Printer,
  Presentation,
  FileSpreadsheet,
  Check,
  ChevronRight,
  Clock,
  Download,
  File,
  FileCode2,
  FileImage,
  FileVideo,
  FileText,
  FolderOpen,
  History,
  Image,
  Link2,
  LoaderCircle,
  Network,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { editor as e, getSheet, useSession, lookup } from '../core/editor'
import { fromTemplate, templates } from '../core/templates'
import { newDoc, newSheet, type Structure, structures } from '../core/model'
import { getTheme } from '../core/design'
import {
  saveTemplate,
  templatesFromLibrary,
  type RecordInfo,
  deleteDraft,
  flush,
  listDrafts,
  loadDraft,
  snapshotDraft,
} from '../io/library'
import { formats, type Format, type ExportOptions, exportFile, openDialog } from '../io/files'
import { assetPath, fileBytes, imageURL } from '../io/assets'
import { fromLines } from '../io/text'
import { download, desktopApp, safeLink } from '../io/bridge'
import { Button, Dialog, DialogButtons, Logo, Row, StructureIcon, StructureMenu, Toggle } from './common'
import { shortcuts } from './shortcuts'
import { AudioDialog, FormulaDialog } from './Media'
import { IdeasDialog } from './Ideas'
import { RichTextDialog } from './RichText'
import { MergeDialog } from './Merge'
import './dialogs.css'

function TemplateDialog() {
  const [name, setName] = useState(e.get().doc.name)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    if (busy || !name.trim()) return
    setBusy(true)
    try {
      await saveTemplate(name)
      e.show(null)
    } catch (error) {
      e.error(error)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog title="存为我的模板" width={440}>
      <form
        onSubmit={(ev) => {
          ev.preventDefault()
          void save()
        }}
      >
        <div className="dialog-body">
          <label className="stack">
            模板名称
            <input
              aria-label="模板名称"
              value={name}
              maxLength={90}
              onChange={(ev) => setName(ev.target.value)}
              autoFocus
              onFocus={(ev) => ev.target.select()}
            />
          </label>
          <p>整份导图会作为本机模板保留，包括画布、主题、任务、评论和附件。再次使用时会创建独立副本。</p>
        </div>
        <DialogButtons ok="保存模板" disabled={busy || !name.trim()} />
      </form>
    </Dialog>
  )
}
export function NewDialog() {
  const [mine, setMine] = useState<RecordInfo[]>([])
  const [remove, setRemove] = useState('')
  useEffect(() => {
    void templatesFromLibrary()
      .then(setMine)
      .catch(() => {})
  }, [])
  const discard = async (record: RecordInfo) => {
    if (remove !== record.key) {
      setRemove(record.key)
      return
    }
    try {
      await deleteDraft(record.key)
      setMine(await templatesFromLibrary())
      setRemove('')
    } catch (error) {
      e.error(error)
    }
  }
  const [kind, setKind] = useState<Structure>('mind')
  function create(index: number) {
    const doc = fromTemplate(index, index === 0 ? kind : undefined)
    e.open(doc)
  }
  return (
    <Dialog width={790} title="新建导图" className="templates-dialog">
      <div className="dialog-body">
        <div className="quick-new">
          <div>
            <h3>从空白开始</h3>
            <StructureMenu value={kind} change={setKind} />
          </div>
          <div>
            <Button icon={Sparkles} className="outline" onClick={() => e.ai('map')}>
              AI 生成导图
            </Button>
            <Button icon={Plus} className="primary" onClick={() => create(0)}>
              新建空白导图
            </Button>
          </div>
        </div>
        {mine.length > 0 && (
          <div className="my-templates">
            <h3>我的模板</h3>
            {mine.map((t) => (
              <div className="library-row" key={t.key}>
                <button className="library-link" onClick={() => void loadDraft(t).catch(e.error)}>
                  <span className="library-icon">
                    <BookTemplate size={18} />
                  </span>
                  <span>
                    <b>{t.name}</b>
                    <small>
                      {t.sheets} 张画布 · {t.count} 个主题
                    </small>
                  </span>
                </button>
                <Button
                  tip={'删除模板 ' + t.name}
                  icon={Trash2}
                  size={15}
                  className={remove === t.key ? 'danger' : ''}
                  onClick={() => void discard(t)}
                >
                  {remove === t.key ? '确认删除' : null}
                </Button>
              </div>
            ))}
          </div>
        )}
        <div className="row template-options">
          <h3>选择模板</h3>
          <div>
            <button className="text-btn" onClick={() => e.show('paste')}>
              <FileText size={14} />
              从文本创建
            </button>
            <button
              className="text-btn"
              onClick={() => {
                e.show(null)
                openDialog()
              }}
            >
              <FolderOpen size={14} />
              打开文件
            </button>
          </div>
        </div>
        <div className="templates">
          {templates.slice(1).map((t, i) => {
            const theme = getTheme(t.theme)
            return (
              <button key={t.name} onClick={() => create(i + 1)}>
                <span
                  style={{
                    background: theme.mode === 'night' ? theme.background : theme.colors[0] + '13',
                    color: theme.root,
                  }}
                >
                  <StructureIcon size={36} kind={t.structure} />
                </span>
                <span>
                  <b>{t.name}</b>
                  <small>{structures[t.structure][0]}</small>
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </Dialog>
  )
}
function Rename() {
  const [name, setName] = useState(e.get().doc.name)
  return (
    <Dialog title="重命名导图" width={395}>
      <form
        onSubmit={(ev) => {
          ev.preventDefault()
          if (name.trim()) {
            e.change((_, doc) => {
              doc.name = name.trim()
            })
            e.show(null)
          }
        }}
      >
        <div className="dialog-body">
          <input
            aria-label="文档名称"
            maxLength={120}
            onFocus={(ev) => ev.target.select()}
            autoFocus
            value={name}
            onChange={(ev) => setName(ev.target.value)}
          />
        </div>
        <DialogButtons disabled={!name.trim()} />
      </form>
    </Dialog>
  )
}
function FromText() {
  const [text, setText] = useState('')
  const [kind, setKind] = useState<Structure>('mind')
  function submit() {
    try {
      const { root } = fromLines(text)
      const sheet = newSheet('画布 1', '', kind)
      root.structureClass = sheet.rootTopic.structureClass
      sheet.rootTopic = root
      e.open(newDoc(root.title.slice(0, 80) || '未命名导图', sheet))
    } catch (error) {
      e.error(error)
    }
  }
  return (
    <Dialog title="从文本创建" width={545}>
      <div className="dialog-body">
        <p>粘贴 Markdown 标题、项目列表，或使用空格和 Tab 缩进的文本。每行会转换为一个主题。</p>
        <textarea
          value={text}
          rows={10}
          autoFocus
          onChange={(ev) => setText(ev.target.value)}
          aria-label="大纲文本"
          placeholder={'# 我的计划\n- 目标\n  - 第一阶段\n  - 第二阶段\n- 预算'}
        />
        <StructureMenu value={kind} change={setKind} />
      </div>
      <DialogButtons ok="生成导图" onClick={submit} disabled={!text.trim()} />
    </Dialog>
  )
}
function Library() {
  const [records, setRecords] = useState<RecordInfo[]>([])
  const [q, setQ] = useState('')
  const [version, setVersion] = useState(false)
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(true)
  async function refresh() {
    try {
      await flush()
      setRecords(await listDrafts())
    } catch (error) {
      e.error(error)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void refresh()
  }, [])
  const items = records.filter(
    (v) => !v.template && !!v.original === version && v.name.toLowerCase().includes(q.toLowerCase()),
  )
  const key = e.get().key
  async function remove(id: string) {
    if (confirm !== id) return setConfirm(id)
    try {
      await deleteDraft(id)
      setConfirm('')
      await refresh()
    } catch (error) {
      e.error(error)
    }
  }
  return (
    <Dialog title="本机草稿" width={590}>
      <div className="dialog-body">
        <div className="row library-actions">
          <div className="seg">
            <button className={!version ? 'active' : ''} onClick={() => setVersion(false)}>
              导图
            </button>
            <button className={version ? 'active' : ''} onClick={() => setVersion(true)}>
              版本快照
            </button>
          </div>
          <div className="field-group">
            <Search size={16} />
            <input placeholder="按名称搜索" value={q} onChange={(ev) => setQ(ev.target.value)} />
          </div>
        </div>
        <small>
          {version
            ? '打开快照会创建新的独立副本。'
            : desktopApp
              ? '此处列出应用保存在本机的草稿。请用「保存」将修改写入 .xmind 文件。'
              : '草稿仅留在当前浏览器，清除网站数据会将其移除。重要内容请保存为 .xmind 文件。'}
        </small>
        <div className="library-list">
          {!items.length && <p>{busy ? '正在加载…' : '还没有匹配的记录'}</p>}
          {items.map((i) => (
            <div key={i.key} className="library-row">
              <button
                className="library-link"
                onClick={() => {
                  if (i.key === key) e.show(null)
                  else void loadDraft(i).catch(e.error)
                }}
              >
                <span className="library-icon">{version ? <Clock size={20} /> : <Network size={20} />}</span>
                <span>
                  <b>{i.name}</b>
                  <small>
                    {new Date(i.modified).toLocaleString('zh-CN')}　{i.sheets} 张画布 · {i.count} 个主题
                  </small>
                </span>
                {i.key === key && <span className="label">当前</span>}
              </button>
              {i.key !== key && (
                <Button
                  icon={Trash2}
                  size={15}
                  className={confirm === i.key ? 'danger' : ''}
                  tip="删除草稿"
                  onClick={() => void remove(i.key)}
                >
                  {confirm === i.key ? '确认删除' : null}
                </Button>
              )}
            </div>
          ))}
        </div>
      </div>
      <footer className="dialog-actions">
        <Button
          icon={History}
          className="outline"
          onClick={() =>
            void snapshotDraft()
              .then(() => {
                setVersion(true)
                void refresh()
              })
              .catch(e.error)
          }
        >
          保存版本快照
        </Button>
        <Button icon={Plus} className="primary" onClick={() => e.show('new')}>
          新建导图
        </Button>
      </footer>
    </Dialog>
  )
}
function LinkDialog() {
  const t = e.node
  const original = t.href ?? ''
  const [mode, setMode] = useState(original.startsWith('xmind:#') ? 'topic' : 'web')
  const [url, setUrl] = useState(/^https?:|mailto:/i.test(original) ? original : '')
  const [q, setQ] = useState('')
  const [target, setTarget] = useState(mode === 'topic' ? original.slice(7) : '')
  const list = useMemo(
    () =>
      e
        .get()
        .doc.sheets.flatMap((s) =>
          Array.from(lookup(s.rootTopic).values(), (entry) => ({ sheet: s.title, node: entry.node })),
        )
        .filter((v) => v.node.id !== t.id && v.node.title.toLowerCase().includes(q.toLowerCase())),
    [q, t.id],
  )
  function set(value: string) {
    e.update((node) => {
      if (!value) delete node.href
      else node.href = value
      if (node.zt) delete node.zt.attachmentName
    })
    e.show(null)
  }
  function submit() {
    if (mode === 'topic' && target) {
      set('xmind:#' + target)
      return
    }
    const link = safeLink(url.includes(':') ? url.trim() : 'https://' + url.trim())
    if (link) set(link)
    else e.notify('请输入有效的网页或邮件链接。', true)
  }
  return (
    <Dialog title="添加链接">
      <form
        onSubmit={(ev) => {
          ev.preventDefault()
          submit()
        }}
      >
        <div className="dialog-body">
          <div className="seg">
            <button type="button" className={mode === 'web' ? 'active' : ''} onClick={() => setMode('web')}>
              <Link2 size={15} />
              网页
            </button>
            <button type="button" className={mode === 'topic' ? 'active' : ''} onClick={() => setMode('topic')}>
              <Network size={15} />
              导图内主题
            </button>
          </div>
          {mode === 'web' ? (
            <input
              aria-label="链接地址"
              autoFocus
              placeholder="https://example.com"
              value={url}
              onChange={(ev) => setUrl(ev.target.value)}
            />
          ) : (
            <>
              <input placeholder="搜索主题" value={q} onChange={(ev) => setQ(ev.target.value)} />
              <div className="targets">
                {list.slice(0, 150).map((v) => (
                  <button
                    type="button"
                    className={'item' + (target === v.node.id ? ' active' : '')}
                    key={v.node.id}
                    onClick={() => setTarget(v.node.id)}
                  >
                    <span>{v.node.title}</span>
                    <small>{v.sheet}</small>
                    {target === v.node.id && <Check size={15} />}
                  </button>
                ))}
              </div>
            </>
          )}
          {original && (
            <button type="button" className="text-btn danger" onClick={() => set('')}>
              移除原链接或附件
            </button>
          )}
        </div>
        <DialogButtons disabled={mode === 'web' ? !url.trim() : !target} />
      </form>
    </Dialog>
  )
}
const formatIcon = (f: Format) =>
  f === 'pptx'
    ? Presentation
    : f === 'xlsx' || f === 'csv'
      ? FileSpreadsheet
      : f === 'docx'
        ? FileText
        : f === 'xmind' || f === 'classic'
          ? Network
          : f === 'png' || f === 'svg'
            ? FileImage
            : f === 'md' || f === 'txt'
              ? FileText
              : f === 'json' || f === 'mm' || f === 'opml'
                ? FileCode2
                : f === 'pdf'
                  ? File
                  : Image
function ExportDialog({ printing = false }: { printing?: boolean }) {
  const s = useSession()
  const [video, showVideo] = useState(false)
  const [fmt, setFormat] = useState<Format>(printing ? 'pdf' : 'png')
  const [scope, setScope] = useState<ExportOptions['scope']>('sheet')
  const [scale, setScale] = useState(2)
  const [alpha, setAlpha] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [padding, setPadding] = useState(40)
  const [name, setName] = useState(s.doc.name)
  const [busy, setBusy] = useState(false)
  const visual = ['pdf', 'png', 'svg'].includes(fmt),
    many = ['docx', 'xlsx', 'pptx', 'pdf', 'xmind', 'classic', 'csv', 'json', 'txt', 'md'].includes(fmt)
  const change = (format: Format) => {
    setFormat(format)
    if (
      !['png', 'svg', 'mm', 'opml'].includes(format) &&
      (format === 'xmind' || format === 'classic' || format === 'csv')
    ) {
      setName(s.doc.name)
      setScope('all')
    } else if (['png', 'svg', 'mm', 'opml'].includes(format) && scope === 'all') setScope('sheet')
  }
  async function submit() {
    try {
      setBusy(true)
      if (
        await exportFile({
          format: fmt,
          print: printing,
          scope,
          scale,
          transparent: alpha,
          padding,
          expand: visual && expanded,
          fileName: name,
        })
      )
        e.show(null)
    } catch (error) {
      e.error(error)
    } finally {
      setBusy(false)
    }
  }
  if (video) {
    const current = getSheet(s)
    const sheets =
      scope === 'all' ? s.doc.sheets : scope === 'branch' ? [{ ...current, rootTopic: e.node }] : [current]
    return <VideoDialog source={mapVideo(sheets, name)} assets={s.doc.assets} close={() => showVideo(false)} />
  }
  return (
    <Dialog width={printing ? 465 : 645} title={printing ? '打印导图' : '导出'} className="export-dialog">
      <div className="dialog-body">
        {printing ? (
          <p>每张画布缩放到一页。确认后可在系统打印窗口选择纸张、方向和打印机。</p>
        ) : (
          <>
            <div className="formats">
              {(Object.keys(formats) as Format[]).map((f) => {
                const Icon = formatIcon(f)
                return (
                  <button key={f} type="button" className={f === fmt ? 'active' : ''} onClick={() => change(f)}>
                    <Icon size={18} />
                    {formats[f][0]}
                  </button>
                )
              })}
              <button type="button" data-export-video disabled={busy} onClick={() => showVideo(true)}>
                <FileVideo size={18} />
                演示视频
              </button>
            </div>
            <p>
              {formats[fmt][2]}
              {fmt === 'classic' ? '。部分新版样式、扩展数据在旧版中无法显示。' : ''}
            </p>
            <Row title="文件名">
              <div className="field-group file-name">
                <input
                  value={name}
                  aria-label="文件名"
                  maxLength={112}
                  onChange={(ev) => setName(ev.target.value)}
                />
                <small>.{formats[fmt][1]}</small>
              </div>
            </Row>
          </>
        )}
        {fmt !== 'csv' && (
          <Row title={printing ? '打印范围' : '导出范围'}>
            <select
              value={scope}
              aria-label="导出范围"
              onChange={(ev) => {
                const next = ev.target.value as ExportOptions['scope']
                setScope(next)
                setName(next === 'branch' ? e.node.title : s.doc.name)
              }}
            >
              {many && <option value="all">全部画布（{s.doc.sheets.length}）</option>}
              <option value="sheet">当前画布 · {getSheet(s).title}</option>
              {!!s.ids.length && <option value="branch">选中分支 · {e.node.title}</option>}
            </select>
          </Row>
        )}
        {visual && (
          <>
            {fmt !== 'svg' && !printing && (
              <Row title="清晰度">
                <div className="seg">
                  {[1, 2, 3, 4].map((k) => (
                    <button key={k} className={k === scale ? 'active' : ''} onClick={() => setScale(k)}>
                      {k}×
                    </button>
                  ))}
                </div>
              </Row>
            )}
            <Row title="留白">
              <div className="row">
                <input
                  type="range"
                  aria-label="留白"
                  min="0"
                  max="120"
                  step="5"
                  value={padding}
                  onChange={(ev) => setPadding(+ev.target.value)}
                />
                <span>{padding} px</span>
              </div>
            </Row>
            <Toggle label="展开折叠分支" checked={expanded} change={setExpanded} />
            {fmt !== 'pdf' && <Toggle label="透明背景" checked={alpha} change={setAlpha} />}
          </>
        )}
      </div>
      <footer className="dialog-actions">
        <Button className="outline" onClick={() => e.show(null)}>
          取消
        </Button>
        <Button
          icon={busy ? LoaderCircle : printing ? Printer : Download}
          className="primary"
          disabled={busy || !name.trim()}
          onClick={() => void submit()}
        >
          {busy ? '正在生成…' : printing ? '打开打印窗口' : '导出 ' + formats[fmt][0]}
        </Button>
      </footer>
    </Dialog>
  )
}
function ShortcutDialog() {
  return (
    <Dialog title="快捷键" width={800}>
      <div className="dialog-body">
        <div className="shortcut-columns">
          {shortcuts.map((group) => (
            <div key={group.title}>
              <h3>{group.title}</h3>
              {group.items.map(([label, keys]) => (
                <div className="shortcut" key={label}>
                  <span>{label}</span>
                  <kbd>{keys}</kbd>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </Dialog>
  )
}
function Help({ about = false }: { about?: boolean }) {
  return (
    <Dialog width={580} title={about ? '关于枝图' : '使用帮助'}>
      <div className="dialog-body help">
        <div className="help-title">
          <Logo size={43} />
          <div>
            <h2>枝图</h2>
            <small>本地思维导图编辑器 · {version}</small>
          </div>
          <Button icon={RefreshCw} size={15} className="outline check-version" onClick={() => e.show('updates')}>
            检查更新
          </Button>
        </div>
        {!about && (
          <>
            <h3>把想法画出来</h3>
            <p>
              双击主题改名。按 Tab 添加子主题，按 Enter
              添加同级主题。把主题拖到另一个主题上可改变层级，拖到上、下边缘可排序。双击空白处创建可自由移动的主题。
            </p>
            <p>
              按住 Shift
              框选或连续点选同级主题，添加外框和概要。选中两个主题后点击「联系」。用触控板双指平移、捏合缩放，或用鼠标拖动画布、滚轮缩放。
            </p>
            <h3>整理与执行</h3>
            <p>
              在大纲中用 Tab 和 Shift + Tab
              调整缩进。通过插入菜单设置任务，拖动看板卡片更新进度。在甘特图空行拖动可排期，拖动色条两端可改变工期。
            </p>
            <p>
              右上角演示按钮会按导图分支生成演示。使用方向键切换，Esc 退出。多人图标可创建或加入协作，AI
              助手可整理文字和扩展主题。
            </p>
          </>
        )}
        <h3>文件与隐私</h3>
        <p>
          可以拖入 .xmind、Markdown、OPML、FreeMind、文本、Word 大纲、Excel 表格、CSV 或 PowerPoint 文字。新旧版
          Xmind 均可打开。保存时沿用原版本，新建文件默认使用新版。如需转换版本，请使用「导出」。加密文件需先解密。
        </p>
        <p>
          草稿自动保存在本机。需要在其他软件使用时，请点「保存」生成
          .xmind。主动连接协作服务或外部模型后，相应内容会发往所选择的服务。
        </p>
        {about && (
          <p>枝图是独立开发的编辑器。Xmind 商标归原权利人所有。界面图标使用 Lucide，相关开源许可随软件提供。</p>
        )}
        {document.getElementById('manual-source') && (
          <Button icon={FileText} className="outline" onClick={() => e.show('manual')}>
            查看完整使用手册
          </Button>
        )}
        {document.getElementById('third-party-notices') && (
          <button className="text-btn" onClick={() => e.show('licenses')}>
            查看第三方组件及许可
          </button>
        )}
        <div className="row">
          <Button className="outline" icon={Sparkles} onClick={() => e.show('aiSetup')}>
            AI 设置
          </Button>
          <Button className="primary" onClick={() => e.show('shortcuts')}>
            查看快捷键
            <ChevronRight size={15} />
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
export function Dialogs({ extra }: { extra?: ReactNode }) {
  const s = useSession()
  switch (s.modal) {
    case 'new':
      return <NewDialog />
    case 'licenses':
      return (
        <Dialog width={740} title="第三方组件及许可">
          <div className="dialog-body">
            <pre className="legal-text">
              {document.querySelector<HTMLTemplateElement>('#third-party-notices')?.content.textContent}
            </pre>
          </div>
        </Dialog>
      )
    case 'manual':
      return <Manual />
    case 'compare':
      return <Compare />
    case 'compatibility':
      return <Compatibility />
    case 'ideas':
      return <IdeasDialog key={s.sid} />
    case 'richTitle':
    case 'richNote':
      return <RichTextDialog key={e.node.id} note={s.modal === 'richNote'} />
    case 'template':
      return <TemplateDialog />
    case 'math':
      return <FormulaDialog key={e.node.id} />
    case 'audio':
      return <AudioDialog key={e.node.id} />
    case 'merge':
      return <MergeDialog />
    case 'rename':
      return <Rename />
    case 'paste':
      return <FromText />
    case 'export':
      return <ExportDialog />
    case 'print':
      return <ExportDialog printing />
    case 'library':
      return <Library />
    case 'link':
      return <LinkDialog />
    case 'shortcuts':
      return <ShortcutDialog />
    case 'help':
    case 'about':
      return <Help about={s.modal === 'about'} />
    case 'updates':
      return <UpdatesDialog />
    case 'confirm': {
      const c = s.confirm
      return c ? (
        <Dialog width={400} title={c.title}>
          <div className="dialog-body">
            <p>{c.message}</p>
          </div>
          <DialogButtons
            ok={c.button}
            danger
            onClick={() => {
              e.show(null)
              c.run()
            }}
          />
        </Dialog>
      ) : null
    }
    case 'image': {
      const src = e.node.image?.src
      const bytes = src && fileBytes(src, s.doc.assets)
      const image = src && imageURL(src, s.doc.assets)
      return (
        <Dialog width={780} title="主题图片">
          <div className="dialog-body">
            {image ? <img className="full-image" alt={e.node.title} src={image} /> : <p>暂不能预览该图片格式。</p>}
          </div>
          {src && bytes && (
            <footer className="dialog-actions">
              <Button
                icon={Download}
                className="primary"
                onClick={() => void download(assetPath(src).split('/').at(-1) ?? 'image', bytes).catch(e.error)}
              >
                保存原图
              </Button>
            </footer>
          )}
        </Dialog>
      )
    }
    default:
      return extra
  }
}
