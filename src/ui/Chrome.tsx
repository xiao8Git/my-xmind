import { hasNumbering, setNumbering } from '../core/extensions'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  FileCheck2,
  Lightbulb,
  BookTemplate,
  Printer,
  Mic,
  Sigma,
  AlertCircle,
  AlignLeft,
  ArrowUpFromLine,
  CalendarCheck,
  Cable,
  Check,
  ChevronDown,
  ChevronUp,
  CircleHelp,
  ClipboardPaste,
  Columns3,
  Copy,
  Download,
  Ellipsis,
  FileClock,
  FileDown,
  FilePlus2,
  FileText,
  Focus,
  FolderOpen,
  FolderOpenDot,
  Frame,
  Fullscreen,
  GalleryVerticalEnd,
  HardDrive,
  HardDriveDownload,
  History,
  ImagePlus,
  Keyboard,
  LayoutList,
  Link,
  List,
  ListTree,
  LoaderCircle,
  Map as MapIcon,
  Maximize,
  MessageCircle,
  MessageSquarePlus,
  Minus,
  MonitorPlay,
  Network,
  NotepadText,
  PaintRoller,
  PanelRight,
  Paperclip,
  Pencil,
  Plus,
  Redo2,
  RefreshCw,
  Scan,
  Scissors,
  Search,
  Settings2,
  Shapes,
  Smile,
  Sparkles,
  SquareDashed,
  SquareMenu,
  SquarePen,
  TableProperties,
  Tag,
  TextSelect,
  Trash2,
  Undo2,
  Columns2,
  UsersRound,
  X,
  ZoomIn,
  type LucideIcon,
} from 'lucide-react'
import { editor as e, getSheet, lookup, useSession, type Panel, type View } from '../core/editor'
import { type Sheet } from '../core/model'
import { openDialog, save, assetDialog } from '../io/files'
import { snapshotDraft } from '../io/library'
import { desktopApp } from '../io/bridge'
import { Button, Item, Logo, Menu, Rule, Split, mod, Floating } from './common'

export const views: [View, string, LucideIcon][] = [
  ['map', '导图', Network],
  ['outline', '大纲', List],
  ['board', '看板', Columns3],
  ['gantt', '甘特图', TableProperties],
]
const saveCopy = () => void save(true)
const newMap = () => e.show('new')
const shortcuts = () => e.show('shortcuts')
const showExport = () => e.show('export')
const play = () => e.patch({ presenting: true, menu: undefined, editing: undefined })
export function EditorHeader({ participants = 0 }: { participants?: number }) {
  const s = useSession()
  const openSearch = () => e.patch(s.search ? { search: false, query: '', filters: undefined } : { search: true })
  return (
    <header className="app-bar">
      <div className="header-left">
        <Menu
          trigger={
            <button className="logo" title="文件菜单" aria-label="文件菜单">
              <Logo />
            </button>
          }
        >
          <Item icon={FilePlus2} label="新建导图" keys={mod + 'N'} onClick={newMap} />
          <Item icon={FolderOpen} label="打开文件…" keys={mod + 'O'} onClick={openDialog} />
          <Item
            icon={GalleryVerticalEnd}
            label="合并导图…"
            disabled={s.readonly}
            onClick={() => e.show('merge')}
          />
          <Item icon={BookTemplate} label="存为我的模板…" onClick={() => e.show('template')} />
          <Item icon={History} label="本机草稿" onClick={() => e.show('library')} />
          <Item icon={ClipboardPaste} label="从文本创建…" onClick={() => e.show('paste')} />
          <Item icon={Lightbulb} label="头脑风暴…" keys={mod + '⇧B'} onClick={() => e.show('ideas')} />
          <Rule />
          <Item icon={Pencil} label="重命名" onClick={() => e.show('rename')} />
          <Item icon={HardDriveDownload} label="保存 .xmind" keys={mod + 'S'} onClick={() => void save()} />
          <Item icon={FileDown} label="另存为…" keys={mod + '⇧S'} onClick={saveCopy} />
          <Item icon={Download} label="导出…" keys={mod + '⇧E'} onClick={showExport} />
          {s.doc.original && <Item icon={Columns2} label="原稿对照…" onClick={() => e.show('compare')} />}
          <Item icon={FileCheck2} label="Xmind 文件检查…" onClick={() => e.show('compatibility')} />
          <Item icon={Printer} label="打印导图…" keys={mod + 'P'} onClick={() => e.show('print')} />
          <Rule />
          <div className="short-history">
            <Item icon={Undo2} label="撤销" disabled={!s.history || s.readonly} onClick={() => e.history()} />
            <Item icon={Redo2} label="重做" disabled={!s.future || s.readonly} onClick={() => e.history(true)} />
            <Rule />
          </div>
          <Item icon={UsersRound} label="实时协作" onClick={() => e.show('collab')} />
          <Item icon={Sparkles} label="AI 创作台…" keys={mod + '⇧I'} onClick={() => e.ai()} />
          <Item icon={Settings2} label="AI 设置" onClick={() => e.show('aiSetup')} />
          {desktopApp && <Item icon={Cable} label="连接外部 AI 工具…" onClick={() => e.show('agentSetup')} />}
          <Item icon={Keyboard} label="快捷键" keys="?" onClick={shortcuts} />
          <Item icon={CircleHelp} label="使用帮助" onClick={() => e.show('help')} />
          <Item icon={RefreshCw} label="检查更新…" onClick={() => e.show('updates')} />
        </Menu>
        <Menu
          trigger={
            <button className="doc-name" title={s.doc.name + ' · 文档操作'} onDoubleClick={() => e.show('rename')}>
              <span>{s.doc.name}</span>
              <ChevronDown size={15} />
            </button>
          }
        >
          <Item icon={Pencil} label="重命名" onClick={() => e.show('rename')} />
          <Item icon={FilePlus2} label="新建导图" keys={mod + 'N'} onClick={newMap} />
          <Item icon={FolderOpenDot} label="打开文件…" onClick={openDialog} />
          <Item icon={History} label="打开本机草稿" onClick={() => e.show('library')} />
          <Item icon={FileClock} label="保存版本快照" onClick={() => void snapshotDraft().catch(e.error)} />
          <Rule />
          <Item icon={Download} label="导出…" onClick={showExport} />
        </Menu>
        {s.sessionName ? (
          <button className="session-tag" onClick={() => e.show('collab')}>
            {s.readonly ? '只读' : '协作中'}
          </button>
        ) : (
          <Button
            icon={
              s.saved === 'error'
                ? AlertCircle
                : s.saved === 'saving'
                  ? LoaderCircle
                  : s.saved === 'saved'
                    ? Check
                    : HardDrive
            }
            size={14}
            className={'save-state ' + s.saved}
            tip={
              s.saved === 'error'
                ? '本机保存失败，请导出备份'
                : s.saved === 'saved'
                  ? '本机草稿已保存，点击查看'
                  : '正在保存本机草稿'
            }
            onClick={() => e.show('library')}
          />
        )}
        <Split />
        <div className="history">
          <Button
            icon={Undo2}
            size={18}
            tip={'撤销 ' + mod + 'Z'}
            onClick={() => e.history()}
            disabled={!s.history || s.readonly}
          />
          <Button
            icon={Redo2}
            size={18}
            tip={'重做 ' + mod + '⇧Z'}
            onClick={() => e.history(true)}
            disabled={!s.future || s.readonly}
          />
        </div>
      </div>
      <div className="view-tabs" role="tablist" aria-label="视图">
        {views.map(([key, label, Icon]) => (
          <button
            key={key}
            role="tab"
            aria-selected={s.view === key}
            onClick={() => e.switchView(key)}
            title={label}
          >
            <Icon size={16.5} strokeWidth={1.95} className={key === 'map' ? 'map-symbol' : ''} />
            <span>{label}</span>
          </button>
        ))}
      </div>
      <div className="header-right">
        <Button icon={Search} size={19} tip={'搜索与替换 ' + mod + 'F'} active={s.search} onClick={openSearch} />
        <Button icon={MonitorPlay} size={20} tip="演示导图" onClick={play} />
        <Button
          icon={UsersRound}
          size={20}
          className="collab-button"
          tip="实时协作"
          active={!!s.sessionName}
          onClick={() => e.show('collab')}
        >
          {!!participants && <span className="peer-count">{participants}</span>}
        </Button>
        <Split />
        <Button icon={FolderOpen} className="open-doc" tip="打开文件" onClick={openDialog}>
          <span>打开</span>
        </Button>
        <div className="save-group">
          <Button
            icon={desktopApp ? HardDriveDownload : Download}
            size={16}
            tip="保存 .xmind"
            onClick={() => void save()}
          >
            <span>保存</span>
          </Button>
          <Menu align="end" trigger={<Button icon={ChevronDown} size={15} tip="更多保存与导出选项" />}>
            <Item icon={FileDown} label="另存为 .xmind" keys={mod + '⇧S'} onClick={saveCopy} />
            {s.doc.original && <Item icon={Columns2} label="原稿对照…" onClick={() => e.show('compare')} />}
            <Item icon={FileCheck2} label="Xmind 文件检查…" onClick={() => e.show('compatibility')} />
            <Item icon={Download} label="导出其他格式…" keys={mod + '⇧E'} onClick={showExport} />
            <Rule />
            <Item icon={FileClock} label="保存版本快照" onClick={() => void snapshotDraft().catch(e.error)} />
            <Item icon={History} label="查看本机草稿" onClick={() => e.show('library')} />
          </Menu>
        </div>
      </div>
    </header>
  )
}
function BranchIcon({ kind }: { kind: 'sibling' | 'child' | 'free' | 'link' | 'summary' }) {
  const shape = {
    sibling: (
      <>
        <rect x="9" y="2.5" width="12.5" height="6.5" rx="2" />
        <rect x="9" y="15" width="12.5" height="6.5" rx="2" />
        <path d="M3 6v9q0 3 3 3h3M3 6h6" />
      </>
    ),
    child: (
      <>
        <rect x="2" y="8.5" width="7" height="7" rx="1.8" />
        <rect x="15" y="2.5" width="7" height="6" rx="1.5" />
        <rect x="15" y="15.5" width="7" height="6" rx="1.5" />
        <path d="M9 12h3V7q0-1.5 1.5-1.5H15M12 12v5q0 1.5 1.5 1.5H15" />
      </>
    ),
    free: (
      <>
        <rect x="2.5" y="5" width="19" height="14" rx="3" />
        <path d="M9 9h6M12 9v6" />
      </>
    ),
    link: (
      <>
        <path d="M4 18V12a7 7 0 017-7h2a7 7 0 017 7v5m-4-4 4 4 3-4" />
        <circle cx="4" cy="19" r="2" />
      </>
    ),
    summary: (
      <>
        <rect x="2" y="3.5" width="8.5" height="5" rx="1.5" />
        <rect x="2" y="15.5" width="8.5" height="5" rx="1.5" />
        <path d="M14 3Q17 3 17 6v3q0 3 4 3-4 0-4 3v3q0 3-3 3" />
      </>
    ),
  }
  return (
    <svg
      viewBox="0 0 24 24"
      width="21"
      height="21"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {shape[kind]}
    </svg>
  )
}
function Tool({
  icon: Icon,
  label,
  children,
  tip,
  active,
  more,
  click,
  cls = '',
}: {
  icon?: LucideIcon
  label: string
  children?: ReactNode
  tip?: string
  click?: () => void
  active?: boolean
  more?: boolean
  cls?: string
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={tip ?? label}
      aria-pressed={active}
      className={'tool ' + cls + (active ? ' active' : '')}
      onClick={click}
    >
      {Icon ? <Icon size={21} strokeWidth={1.75} /> : children}
      <span>
        {label}
        {more && <ChevronDown size={11} strokeWidth={2} />}
      </span>
    </button>
  )
}
function InsertItems() {
  const s = useSession()
  return (
    <>
      <div className="mobile-insert">
        {s.view === 'map' ? (
          <>
            <Item icon={Link} label="联系" onClick={e.relation} />
            <Item icon={SquareDashed} label="外框" onClick={() => e.group('boundary')} />
            <Item icon={ListTree} label="概要" onClick={() => e.group('summary')} />
          </>
        ) : (
          <>
            <Item icon={AlignLeft} label="减少缩进" onClick={() => e.reorder('outdent')} />
            <Item icon={ListTree} label="增加缩进" onClick={() => e.reorder('indent')} />
          </>
        )}
        <Rule />
      </div>
      <Item icon={ImagePlus} label="图片…" onClick={() => assetDialog(true)} />
      <Item icon={Link} label="链接…" keys={mod + 'K'} onClick={() => e.show('link')} />
      <Item icon={Paperclip} label="附件…" onClick={() => assetDialog(false)} />
      <Item icon={Sigma} label="数学公式…" onClick={() => e.show('math')} />
      <Item icon={Mic} label="语音备注…" onClick={() => e.show('audio')} />
      <Item icon={Lightbulb} label="头脑风暴…" onClick={() => e.show('ideas')} />
      <Item icon={Tag} label="标签与备注" onClick={() => e.panel('info')} />
      <Item icon={MessageSquarePlus} label="标注" onClick={() => e.add('callout')} />
      <Item icon={MessageCircle} label="评论" onClick={() => e.panel('comments')} />
      <Rule />
      <Item icon={CalendarCheck} label="任务与日期" onClick={() => e.panel('task')} />
      <Item icon={Check} label="切换待办状态" onClick={() => e.toggleTask()} />
      <Item icon={ArrowUpFromLine} label="父主题" keys={mod + 'Enter'} onClick={() => e.add('parent')} />
      <Item icon={TextSelect} label="自由主题" onClick={() => e.add('detached')} />
      <Item icon={ListTree} label="分支编号" onClick={() => e.update((t) => setNumbering(t, !hasNumbering(t)))} />
    </>
  )
}
export function Toolbar() {
  const s = useSession()
  const panel = (name: Panel) => e.panel(s.panel === name ? null : name)
  if (s.readonly) return null
  return (
    <div className={'toolbar-shell ' + (s.view === 'outline' ? 'inline-toolbar' : '')}>
      <div className="tools" role="toolbar" aria-label="编辑导图">
        <Tool label="主题" tip="插入同级主题  Enter" click={() => e.add('sibling')}>
          <BranchIcon kind="sibling" />
        </Tool>
        <Tool label="子主题" tip="插入子主题  Tab" click={() => e.add('child')}>
          <BranchIcon kind="child" />
        </Tool>
        {s.view === 'map' ? (
          <Tool
            label="自由主题"
            tip="添加自由主题，或双击画布空白处"
            cls="free-tool"
            click={() => e.add('detached')}
          >
            <BranchIcon kind="free" />
          </Tool>
        ) : (
          <>
            <Tool cls="wide-tool" icon={AlignLeft} label="减少缩进" click={() => e.reorder('outdent')} />
            <Tool cls="wide-tool" icon={ListTree} label="增加缩进" click={() => e.reorder('indent')} />
          </>
        )}
        {s.view === 'map' && (
          <>
            <Split />
            <Tool cls="wide-tool" label="联系" tip="连接两个主题" active={!!s.linkFrom} click={e.relation}>
              <BranchIcon kind="link" />
            </Tool>
            <Tool
              cls="wide-tool"
              label="外框"
              icon={SquareDashed}
              tip="给选中的同级主题添加外框"
              click={() => e.group('boundary')}
            />
            <Tool cls="wide-tool" label="概要" tip="为选中的同级主题添加概要" click={() => e.group('summary')}>
              <BranchIcon kind="summary" />
            </Tool>
          </>
        )}
        <Split />
        <Tool icon={Smile} label="标记" active={s.panel === 'markers'} click={() => panel('markers')} />
        <Tool icon={NotepadText} label="备注" active={s.panel === 'info'} click={() => panel('info')} />
        <Menu align="center" trigger={<Tool icon={Plus} label="插入" more />}>
          <InsertItems />
        </Menu>
        <Split />
        <Tool
          icon={PaintRoller}
          label="格式"
          active={s.panel === 'style' || s.panel === 'map'}
          click={() => e.panel(s.panel === 'style' || s.panel === 'map' ? null : s.ids.length ? 'style' : 'map')}
        />
        <Tool icon={Sparkles} label="AI 助手" active={s.panel === 'ai'} click={() => panel('ai')} cls="ai-tool" />
      </div>
    </div>
  )
}
function SheetName({ sheet }: { sheet: Sheet }) {
  const [name, setName] = useState(sheet.title)
  const finished = useRef(false)
  function end(save: boolean) {
    if (finished.current) return
    finished.current = true
    if (save && name.trim())
      e.change((_, d) => {
        const match = d.sheets.find((t) => t.id === sheet.id)
        if (match) match.title = name.trim()
      })
    e.patch({ editSheet: undefined })
  }
  return (
    <input
      aria-label="画布名称"
      autoFocus
      onFocus={(ev) => ev.currentTarget.select()}
      value={name}
      onChange={(ev) => setName(ev.target.value)}
      maxLength={120}
      onBlur={() => end(true)}
      onKeyDown={(ev) => {
        if (!ev.nativeEvent.isComposing && (ev.key === 'Enter' || ev.key === 'Escape')) end(ev.key === 'Enter')
      }}
    />
  )
}
const zoomValues = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]
export function StatusBar({ mini, toggleMini }: { mini: boolean; toggleMini: () => void }) {
  const s = useSession(),
    sheet = getSheet(s)
  const map = s.view === 'map'
  const sheetBar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    sheetBar.current
      ?.querySelector<HTMLElement>('.active')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [s.sid])
  return (
    <footer className="status-bar">
      <div className="sheets">
        <Menu trigger={<Button icon={GalleryVerticalEnd} size={17} tip="全部画布" />}>
          {s.doc.sheets.map((t) => (
            <Item
              key={t.id}
              icon={SquareMenu}
              label={t.title}
              active={sheet.id === t.id}
              onClick={() => e.switchSheet(t.id)}
            />
          ))}
        </Menu>
        <Split />
        <div className="sheet-list" ref={sheetBar}>
          {s.doc.sheets.map((t) =>
            s.editSheet === t.id ? (
              <SheetName key={t.id} sheet={t} />
            ) : (
              <div
                key={t.id}
                className={'sheet-tab' + (t.id === s.sid ? ' active' : '')}
                onContextMenu={(ev) => {
                  ev.preventDefault()
                  e.patch({ menu: { kind: 'sheet', id: t.id, x: ev.clientX, y: ev.clientY } })
                }}
              >
                <button
                  title={t.title}
                  onClick={() => e.switchSheet(t.id)}
                  onDoubleClick={() => e.patch({ editSheet: t.id })}
                >
                  {t.title}
                </button>
                {t.id === s.sid && (
                  <button
                    aria-label="画布操作"
                    onClick={(ev) => e.patch({ menu: { kind: 'sheet', id: t.id, x: ev.clientX, y: ev.clientY } })}
                  >
                    <ChevronDown size={13} />
                  </button>
                )}
              </div>
            ),
          )}
        </div>
        <Button icon={Plus} size={18} tip="添加画布" disabled={s.readonly} onClick={() => e.addSheet()} />
      </div>
      <div className="status-right">
        <span className="count">
          {s.ids.length > 1 ? '已选 ' + s.ids.length + ' / ' : ''}
          {lookup(sheet.rootTopic).size} 个主题
        </span>
        {map && (
          <>
            <Split />
            <Button icon={MapIcon} active={mini} tip="缩略导航" size={17} onClick={toggleMini} />
            <Button icon={Scan} tip="适应画布" size={18} onClick={() => e.reveal()} />
            <Split />
            <div className="zoom-actions">
              <Button icon={Minus} size={16} tip="缩小" onClick={() => e.reveal('step', 1 / 1.15)} />
              <Menu
                align="center"
                trigger={
                  <Button className="zoom-num" tip="缩放比例">
                    {Math.round(s.zoom * 100)}%<ChevronUp size={12} />
                  </Button>
                }
              >
                <Item icon={Maximize} label="适应画布" keys={mod + '0'} onClick={() => e.reveal()} />
                <Item icon={Focus} label="定位中心" onClick={() => e.reveal('origin')} />
                <Rule />
                {zoomValues.map((v) => (
                  <Item
                    key={v}
                    label={Math.round(v * 100) + '%'}
                    active={Math.round(s.zoom * 100) === v * 100}
                    onClick={() => e.reveal('scale', v)}
                  />
                ))}
              </Menu>
              <Button icon={Plus} size={16} tip="放大" onClick={() => e.reveal('step', 1.15)} />
            </div>
          </>
        )}
        <Split />
        <Button
          icon={Fullscreen}
          size={17}
          tip="专注模式"
          onClick={() => e.patch({ zen: true, reveal: { kind: 'fit' } })}
        />
        <Menu align="end" trigger={<Button icon={CircleHelp} size={17} tip="帮助与快捷键" />}>
          <Item icon={Keyboard} label="快捷键" onClick={shortcuts} />
          <Item icon={CircleHelp} label="使用帮助" onClick={() => e.show('help')} />
          <Item icon={RefreshCw} label="检查更新…" onClick={() => e.show('updates')} />
          <Item icon={FileText} label="关于枝图" onClick={() => e.show('about')} />
        </Menu>
      </div>
    </footer>
  )
}
export function ContextMenu() {
  const s = useSession(),
    m = s.menu
  if (!m) return null
  const id = m.id!
  const close = () => e.patch({ menu: undefined })
  const isRoot = s.doc.sheets.find((t) => t.id === s.sid)?.rootTopic.id === id
  return (
    <Floating at={m} close={close} className="context-menu">
      {m.kind === 'sheet' ? (
        <>
          <Item icon={Pencil} label="重命名画布" onClick={() => e.patch({ editSheet: id })} />
          <Item icon={Copy} label="复制画布" onClick={() => e.addSheet(id)} />
          <Item icon={Plus} label="新建画布" onClick={() => e.addSheet()} />
          <Rule />
          <Item
            icon={Trash2}
            label="删除画布"
            danger
            disabled={s.doc.sheets.length === 1}
            onClick={() => e.deleteSheet(id)}
          />
        </>
      ) : m.kind === 'decoration' ? (
        <>
          <Item icon={SquarePen} label="编辑文字和样式" onClick={() => e.selectDecoration(id)} />
          <Item icon={Trash2} label="删除" danger onClick={() => e.delete()} />
        </>
      ) : m.kind === 'canvas' ? (
        <>
          <Item icon={Sparkles} label="AI 生成导图…" onClick={() => e.ai('map')} />
          <Item icon={TextSelect} label="插入自由主题" onClick={() => e.add('detached', m.at)} />
          <Item icon={ClipboardPaste} label="粘贴主题" disabled={!e.clipboard} onClick={() => e.paste()} />
          <Rule />
          <Item icon={ListTree} label="展开所有分支" onClick={() => e.collapseTo(999)} />
          <Item icon={List} label="只看主分支" onClick={() => e.collapseTo(1)} />
          <Item icon={ZoomIn} label="适应画布" onClick={() => e.reveal()} />
          <Item icon={Settings2} label="画布设置" onClick={() => e.panel('map')} />
        </>
      ) : (
        <>
          <Item icon={Pencil} label="编辑主题" keys="F2" onClick={() => e.startEdit(id)} />
          <Item
            icon={SquarePen}
            label="编辑局部文字样式…"
            disabled={s.readonly}
            onClick={() => {
              e.select([id])
              e.show('richTitle')
            }}
          />
          <Item
            icon={Sparkles}
            label="AI 拓展分支…"
            onClick={() => {
              if (!s.ids.includes(id)) e.select([id])
              e.ai('ideas')
            }}
          />
          <Item icon={Plus} label="添加子主题" keys="Tab" onClick={() => e.add('child')} />
          <Item icon={ListTree} label="添加同级主题" keys="Enter" onClick={() => e.add('sibling')} />
          <Item icon={ArrowUpFromLine} label="添加父主题" disabled={isRoot} onClick={() => e.add('parent')} />
          <Rule />
          <Item
            icon={Scissors}
            label="剪切"
            keys={mod + 'X'}
            disabled={isRoot}
            onClick={() => {
              e.copy()
              e.delete()
            }}
          />
          <Item
            icon={Copy}
            label="复制"
            keys={mod + 'C'}
            onClick={() => {
              e.copy()
              e.notify('已复制主题')
            }}
          />
          <Item
            icon={ClipboardPaste}
            label="粘贴"
            keys={mod + 'V'}
            disabled={!e.clipboard}
            onClick={() => e.paste()}
          />
          <Item icon={LayoutList} label="创建副本" keys={mod + 'D'} onClick={e.duplicate} />
          <Rule />
          <Item icon={Shapes} label="主题样式" onClick={() => e.panel('style')} />
          <Item icon={NotepadText} label="备注与标签" onClick={() => e.panel('info')} />
          <Item icon={CalendarCheck} label="任务…" onClick={() => e.panel('task')} />
          <Item icon={MessageCircle} label="评论" onClick={() => e.panel('comments')} />
          <Item icon={Link} label="链接…" onClick={() => e.show('link')} />
          <Item
            icon={Frame}
            label="聚焦此分支"
            onClick={() => e.patch({ focus: id, view: 'map', reveal: { kind: 'fit' } })}
          />
          <Rule />
          <Item icon={Trash2} label="删除主题" danger disabled={isRoot} onClick={() => e.delete()} />
        </>
      )}
    </Floating>
  )
}
export function ZenExit() {
  return (
    <Button
      className="zen-exit outline"
      icon={X}
      tip="退出专注模式"
      onClick={() => e.patch({ zen: false, reveal: { kind: 'fit' } })}
    >
      退出专注
    </Button>
  )
}
export function MobileMenu() {
  return (
    <Menu align="end" trigger={<Button icon={Ellipsis} tip="更多操作" />}>
      <Item icon={Sparkles} label="AI 创作台…" onClick={() => e.ai()} />
      <Item icon={PanelRight} label="显示格式" onClick={() => e.panel('map')} />
      <Item icon={Download} label="导出" onClick={showExport} />
    </Menu>
  )
}
