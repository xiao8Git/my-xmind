import { useState, type ReactNode } from 'react'
import { AudioCard } from './Media'
import {
  Mic,
  Sigma,
  CalendarCheck,
  Check,
  ChevronRight,
  CircleSlash,
  ExternalLink,
  ImagePlus,
  Images,
  Scan,
  Link2,
  MessageCircle,
  Paperclip,
  Plus,
  Trash2,
  X,
} from 'lucide-react'
import { editor as e, selected, useSession, type Panel } from '../core/editor'
import { noteRuns, runCss } from '../core/rich'
import {
  comments,
  commentTime,
  setTitle,
  id,
  markerGroups,
  noteOf,
  setNote,
  taskProgress,
  type Topic,
} from '../core/model'
import { findDecoration } from '../core/tree'
import { predecessors, wouldCycle } from '../core/schedule'
import { iso, localDay } from '../core/tasks'
import { color, designOf, palette } from '../core/design'
import { arrows, patterns, decorationStyle } from '../core/decoration'
import { imageURL } from '../io/assets'
import { assetDialog, openHref, clearImage } from '../io/files'
import { Marker, topicIcons } from '../view/Drawing'
import { Button, ColorPicker, Row, Section, Toggle } from './common'
import { MapPanel, StylePanel } from './DesignPanel'

function Markers({ t }: { t: Topic }) {
  return (
    <>
      <Section
        title="主题图标"
        option={
          <button
            className="text-btn"
            onClick={() =>
              e.update((n) => {
                if (n.zt) delete n.zt.icon
              })
            }
          >
            移除
          </button>
        }
      >
        <div className="icon-grid">
          {Object.entries(topicIcons).map(([k, Sym]) => (
            <Button
              icon={Sym}
              key={k}
              tip={k}
              active={t.zt?.icon === k}
              onClick={() =>
                e.update((n) => {
                  ;(n.zt ??= {}).icon = t.zt?.icon === k ? undefined : k
                })
              }
            />
          ))}
        </div>
      </Section>
      {markerGroups.map(([group, items]) => (
        <Section key={group} title={group}>
          <div className="icon-grid">
            {items.map((k) => (
              <Button
                key={k}
                tip={k}
                active={!!t.markers?.some((m) => m.markerId === k)}
                onClick={() => e.marker(k)}
              >
                <Marker name={k} size={20} />
              </Button>
            ))}
          </div>
        </Section>
      ))}
      <Section>
        <Button
          icon={CircleSlash}
          className="outline wide"
          onClick={() =>
            e.update((n) => {
              delete n.markers
              if (n.zt?.task) delete n.zt.task.progress
            })
          }
        >
          清除全部标记
        </Button>
      </Section>
    </>
  )
}
function Labels({ t }: { t: Topic }) {
  const [text, setText] = useState('')
  const add = () => {
    if (!text.trim()) return
    const labels = text
      .split(/[,，、\n]/)
      .map((v) => v.trim())
      .filter(Boolean)
    e.update((n) => {
      n.labels = [...new Set([...(n.labels ?? []), ...labels])]
    })
    setText('')
  }
  return (
    <>
      {!!t.labels?.length && (
        <div className="labels-wrap">
          {t.labels.map((label, i) => (
            <button
              key={i}
              className="label"
              onClick={() =>
                e.update((n) => {
                  n.labels = n.labels?.filter((v) => v !== label)
                })
              }
            >
              {label}
              <X size={12} />
            </button>
          ))}
        </div>
      )}
      <div className="field-group">
        <input
          placeholder="输入标签，回车添加"
          value={text}
          onChange={(ev) => setText(ev.target.value)}
          onKeyDown={(ev) => {
            if (ev.key === 'Enter' && !ev.nativeEvent.isComposing) add()
          }}
        />
        <Button icon={Plus} tip="添加标签" onClick={add} />
      </div>
    </>
  )
}
function InfoPanel({ t }: { t: Topic }) {
  const { doc } = e.get()
  const attachment = t.href?.startsWith('xap:')
  return (
    <>
      <Section
        title="备注"
        option={
          <button className="text-btn" disabled={e.get().readonly} onClick={() => e.show('richNote')}>
            富文本编辑
          </button>
        }
      >
        <textarea
          aria-label="主题备注"
          rows={7}
          placeholder="记录想法、资料或补充说明…"
          value={noteOf(t)}
          onChange={(ev) => e.update((n) => setNote(n, ev.target.value), [t.id], 'note:' + t.id)}
        />
        {Boolean(t.notes?.html || t.notes?.realHTML) && (
          <>
            <div className="run-preview compact">
              {noteRuns(t).map((r, i) => (
                <span key={i} style={runCss(r)}>
                  {r.text}
                </span>
              ))}
            </div>
            <small>编辑复杂备注时，表格等会转为文字。</small>
          </>
        )}
        {noteOf(t) && (
          <Toggle
            label="在画布显示备注"
            checked={t.notesDisplay === 'block'}
            change={(value) =>
              e.update(
                (n) => {
                  n.notesDisplay = value ? 'block' : 'icon'
                },
                [t.id],
              )
            }
          />
        )}
        {t.notesDisplay === 'block' && <small>画布预览最多显示 10 行，点击可查看全部内容。</small>}
      </Section>
      <Section title="标签">
        <Labels t={t} key={t.id} />
      </Section>
      <Section title="链接与附件">
        {t.href && t.href !== t.zt?.audio?.src && (
          <div className="attachment-card">
            <Button icon={attachment ? Paperclip : ExternalLink} size={16} onClick={() => openHref(t)}>
              <span>{attachment ? (t.zt?.attachmentName ?? t.href) : t.href}</span>
            </Button>
            <Button
              icon={X}
              size={15}
              tip="移除链接"
              onClick={() =>
                e.update((n) => {
                  delete n.href
                  if (n.zt) delete n.zt.attachmentName
                })
              }
            />
          </div>
        )}
        <div className="row">
          <Button icon={Link2} size={16} className="outline grow" onClick={() => e.show('link')}>
            {t.href ? '修改链接' : '添加链接'}
          </Button>
          <Button icon={Paperclip} size={16} className="outline grow" onClick={() => assetDialog(false)}>
            附件
          </Button>
        </div>
      </Section>
      <Section title="图片与公式">
        {t.image && (
          <>
            <button className="image-preview" onClick={() => e.show('image')}>
              <img src={imageURL(t.image.src, doc.assets)} alt="主题附图" />
            </button>
            <Row title="图片位置">
              <select
                className="decor-select"
                aria-label="图片位置"
                value={t.image.align ?? t.zt?.imagePosition ?? 'top'}
                onChange={(ev) => {
                  const position = ev.target.value as 'top' | 'bottom' | 'left' | 'right'
                  e.update(
                    (node) => {
                      if (node.image) {
                        node.image.align = position
                        if (node.zt) delete node.zt.imagePosition
                      }
                    },
                    [t.id],
                  )
                }}
              >
                <option value="top">文字上方</option>
                <option value="bottom">文字下方</option>
                <option value="left">文字左侧</option>
                <option value="right">文字右侧</option>
              </select>
            </Row>
            <Row title="显示宽度">
              <input
                type="range"
                step="5"
                min="36"
                max={Math.max(600, t.image.width ?? 0)}
                value={t.image.width ?? 140}
                onChange={(ev) => {
                  const width = Number(ev.target.value)
                  e.update(
                    (n) => {
                      if (n.image) {
                        n.image.height = Math.round(((n.image.height ?? 96) * width) / (n.image.width ?? 140))
                        n.image.width = width
                      }
                    },
                    [t.id],
                    'pic:' + t.id,
                  )
                }}
              />
              <Button icon={Trash2} tip="移除图片" size={15} onClick={() => e.update(clearImage, [t.id])} />
            </Row>
          </>
        )}
        <div className="row">
          <Button icon={ImagePlus} size={16} className="outline grow" onClick={() => assetDialog(true)}>
            {t.image ? '更换图片' : '插入图片'}
          </Button>
          <Button icon={Sigma} size={16} className="outline grow" onClick={() => e.show('math')}>
            {t.zt?.math ? '编辑公式' : '公式'}
          </Button>
        </div>
        <div className="row">
          <Button
            className="outline grow"
            icon={Images}
            size={16}
            onClick={() => e.ai(undefined, { art: 'sticker' })}
          >
            AI 配图
          </Button>
          {t.image && (
            <Button
              className="outline grow"
              icon={Scan}
              data-cutout
              size={16}
              onClick={() => e.ai(undefined, { art: 'cutout' })}
            >
              去背景
            </Button>
          )}
        </div>
      </Section>
      <Section title="语音备注">
        <AudioCard t={t} />
        <Button icon={Mic} size={16} className="outline wide" onClick={() => e.show('audio')}>
          {t.zt?.audio ? '管理语音备注' : '录音或添加音频'}
        </Button>
      </Section>
      <Section>
        <Button className="wide outline" icon={CalendarCheck} onClick={() => e.panel('task')}>
          任务与日期
          <ChevronRight size={14} />
        </Button>
        <Button className="wide outline" icon={MessageCircle} onClick={() => e.panel('comments')}>
          主题评论
          <ChevronRight size={14} />
        </Button>
      </Section>
    </>
  )
}
export function TaskPanel({ t }: { t: Topic }) {
  const progress = taskProgress(t)
  const task = t.zt?.task
  const active = progress !== undefined || !!task
  const dependencies = predecessors(t)
  const choices = [...e.index.values()].filter(
    ({ node }) =>
      node.id !== t.id && (!!node.zt?.task || taskProgress(node) != null) && !dependencies.includes(node.id),
  )
  const addDependency = (id: string) => {
    if (!id) return
    if (wouldCycle(e.index, t.id, id)) {
      e.notify('无法设置循环依赖，请选择其他前置任务。', true)
      return
    }
    e.setTask({ dependsOn: [...dependencies, id] })
  }
  const priority = t.markers?.find((m) => m.markerId.startsWith('priority-'))?.markerId
  return (
    <>
      <Section title="任务信息">
        <Toggle label="设为任务" checked={active} change={(v) => e.setTask(v ? { progress: 0 } : null)} />
        <label className="stack">
          主题标题
          <input
            aria-label="任务标题"
            value={t.title}
            onChange={(ev) =>
              e.update(
                (n) => {
                  setTitle(n, ev.target.value)
                },
                [t.id],
                'title:' + t.id,
              )
            }
          />
        </label>
        <label className="stack">
          负责人
          <input
            placeholder="输入成员姓名"
            value={task?.owner ?? ''}
            onChange={(ev) => e.setTask({ owner: ev.target.value })}
          />
        </label>
        <Toggle
          label="里程碑"
          checked={!!task?.milestone}
          change={(v) =>
            e.setTask(
              v ? { milestone: true, start: task?.due || task?.start || iso(localDay()) } : { milestone: false },
            )
          }
        />
        <label className="stack">
          {task?.milestone ? '里程碑日期' : '开始日期'}
          <input
            type="date"
            value={task?.start ?? ''}
            onChange={(ev) => {
              const start = ev.target.value
              e.setTask({ start, ...(task?.due && task.due < start ? { due: start } : {}) })
            }}
          />
        </label>
        {!task?.milestone && (
          <label className="stack">
            截止日期
            <input
              type="date"
              value={task?.due ?? ''}
              onChange={(ev) => {
                const due = ev.target.value
                e.setTask({ due, ...(task?.start && due && task.start > due ? { start: due } : {}) })
              }}
            />
          </label>
        )}
        <Row title="完成进度">
          <strong className="blue">{progress ?? 0}%</strong>
        </Row>
        <input
          aria-label="完成进度"
          type="range"
          min={0}
          max={100}
          step={5}
          value={progress ?? 0}
          onChange={(ev) => e.setTask({ progress: Number(ev.target.value) })}
        />
        <div className="seg">
          {[0, 25, 50, 75, 100].map((p) => (
            <button key={p} className={progress === p ? 'active' : ''} onClick={() => e.setTask({ progress: p })}>
              {p}%
            </button>
          ))}
        </div>
        <Button
          icon={Check}
          className={'wide ' + (progress === 100 ? 'outline' : 'primary')}
          onClick={() => e.setTask({ progress: progress === 100 ? 0 : 100 })}
        >
          {progress === 100 ? '重新打开任务' : '标记完成'}
        </Button>
      </Section>
      <Section title="前置任务">
        {dependencies.map((k) => {
          const parent = e.index.get(k)?.node
          return (
            <div className="dependency-row" key={k}>
              <button disabled={!parent} onClick={() => e.select([k], true)}>
                {parent ? (taskProgress(parent) === 100 ? '✓ ' : '') + parent.title : '任务已移除'}
              </button>
              <Button
                icon={X}
                size={14}
                tip="移除依赖"
                onClick={() => e.setTask({ dependsOn: dependencies.filter((x) => x !== k) })}
              />
            </div>
          )
        })}
        <select aria-label="添加前置任务" value="" onChange={(ev) => addDependency(ev.target.value)}>
          <option value="">{choices.length ? '选择前置任务…' : '没有其他可用任务'}</option>
          {choices.map(({ node }) => (
            <option key={node.id} value={node.id}>
              {node.title}
            </option>
          ))}
        </select>
        <small>在甘特图中使用「按依赖排期」，可将此任务移到前置任务结束之后。</small>
      </Section>
      <Section title="优先级">
        <div className="icon-grid">
          {markerGroups[0][1].map((k) => (
            <Button key={k} tip={k} active={priority === k} onClick={() => e.marker(k)}>
              <Marker name={k} size={20} />
            </Button>
          ))}
        </div>
      </Section>
      <Section title="标签">
        <Labels key={t.id} t={t} />
      </Section>
      <Section title="备注">
        <textarea
          aria-label="任务备注"
          rows={4}
          value={noteOf(t)}
          placeholder="补充任务详情…"
          onChange={(ev) => e.update((n) => setNote(n, ev.target.value), [t.id], 'note:' + t.id)}
        />
      </Section>
    </>
  )
}
function Comments({ t }: { t: Topic }) {
  const [body, setBody] = useState('')
  const [author, setAuthor] = useState(e.get().sessionName ?? '我')
  const list = comments(t)
  function add() {
    if (!body.trim()) return
    const message = { id: id(), author: author.trim() || '我', content: body.trim(), time: Date.now() }
    e.update(
      (n) => {
        n.comments = [...(Array.isArray(n.comments) ? n.comments : []), message]
      },
      [t.id],
    )
    setBody('')
  }
  return (
    <>
      <Section title="评论">
        {list.length === 0 ? (
          <div className="empty-small">还没有评论。可以在这里记录讨论和修改建议。</div>
        ) : (
          list.map((c) => (
            <div key={c.id} className={'comment' + (c.resolved ? ' resolved' : '')}>
              <div className="row">
                <strong>{c.author}</strong>
                <small>{commentTime(c) ? new Date(commentTime(c)!).toLocaleDateString() : ''}</small>
              </div>
              <p>{c.content}</p>
              <div className="row">
                <button
                  type="button"
                  className="text-btn"
                  onClick={() =>
                    e.update(
                      (n) => {
                        const current = comments(n).find((v) => v.id === c.id)
                        if (current) current.resolved = !current.resolved
                      },
                      [t.id],
                    )
                  }
                >
                  {c.resolved ? '重新打开' : '标为已解决'}
                </button>
                <Button
                  icon={Trash2}
                  size={14}
                  tip="删除评论"
                  onClick={() =>
                    e.update(
                      (n) => {
                        if (Array.isArray(n.comments)) n.comments = n.comments.filter((v) => v.id !== c.id)
                      },
                      [t.id],
                    )
                  }
                />
              </div>
            </div>
          ))
        )}
        <input
          placeholder="你的名字"
          value={author}
          onChange={(ev) => setAuthor(ev.target.value)}
          maxLength={32}
        />
        <textarea
          rows={4}
          aria-label="评论内容"
          value={body}
          placeholder="添加评论…"
          onChange={(ev) => setBody(ev.target.value)}
        />
        <Button icon={MessageCircle} className="primary wide" disabled={!body.trim()} onClick={add}>
          添加评论
        </Button>
      </Section>
    </>
  )
}
function DecorationPanel({ itemId }: { itemId: string }) {
  const item = findDecoration(e.sheet, itemId)?.item
  if (!item) return null
  const style = decorationStyle(item, designOf(e.sheet), '#828BAB')
  const line = style.line
  const set = (key: string, value: string) => e.decorate(undefined, { [key]: value })
  const selectOptions = (
    label: string,
    key: string,
    selected: string,
    values: Record<string, string>,
    prefix = '',
  ) => (
    <Row title={label}>
      <select
        className="decor-select"
        aria-label={label}
        value={selected}
        onChange={(ev) => set(key, prefix + ev.target.value)}
      >
        {!Object.hasOwn(values, selected) && <option value={selected}>原文件样式</option>}
        {Object.entries(values).map(([k, name]) => (
          <option key={k} value={k}>
            {name}
          </option>
        ))}
      </select>
    </Row>
  )
  return (
    <Section title={item.class === 'boundary' ? '外框' : item.class === 'relationship' ? '联系线' : '概要'}>
      {item.class !== 'summary' && (
        <label className="stack">
          文字
          <input
            key={itemId}
            value={item.title ?? ''}
            maxLength={200}
            aria-label="标注文字"
            placeholder="输入说明"
            onChange={(ev) => e.decorate(ev.target.value)}
          />
        </label>
      )}
      <Row title="线条颜色">
        <input
          type="color"
          value={line}
          onChange={(ev) => e.decorate(undefined, { 'line-color': ev.target.value })}
        />
      </Row>
      <ColorPicker colors={palette} value={line} change={(c) => e.decorate(undefined, { 'line-color': c })} />
      <Row title="线宽">
        <input
          type="range"
          aria-label="线宽"
          min={0.5}
          max={14}
          step={0.5}
          value={style.width}
          onChange={(ev) => set('line-width', ev.target.value + 'pt')}
        />
      </Row>
      {selectOptions(
        '线型',
        'line-pattern',
        style.properties['line-pattern'] ?? (item.class === 'summary' ? 'solid' : 'dash'),
        patterns,
      )}
      {item.class !== 'summary' && (
        <>
          <Row title="文字颜色">
            <input
              type="color"
              aria-label="文字颜色"
              value={color(style.text, '#333333').slice(0, 7)}
              onChange={(ev) => set('fo:color', ev.target.value)}
            />
          </Row>
          <Row title="文字大小">
            <input
              type="number"
              aria-label="文字大小"
              className="decor-select"
              min={4}
              max={128}
              value={style.fontSize}
              onChange={(ev) => {
                if (ev.target.value) set('fo:font-size', ev.target.value + 'pt')
              }}
            />
          </Row>
          <Toggle
            label="粗体"
            checked={style.fontWeight >= 600}
            change={(on) => set('fo:font-weight', on ? 'bold' : 'normal')}
          />
        </>
      )}
      {item.class === 'summary' &&
        selectOptions(
          '概要形状',
          'shape-class',
          style.shape ?? 'curly',
          { curly: '大括号', round: '圆弧', square: '方括号', angle: '尖括号', line: '直线' },
          'org.xmind.summaryShape.',
        )}
      {item.class === 'relationship' && (
        <>
          {selectOptions('起点箭头', 'arrow-begin-class', style.arrowStart, arrows, 'org.xmind.arrowShape.')}
          {selectOptions('终点箭头', 'arrow-end-class', style.arrowEnd, arrows, 'org.xmind.arrowShape.')}
          {selectOptions(
            '路径',
            'shape-class',
            style.shape ?? 'curved',
            { curved: '曲线', straight: '直线' },
            'org.xmind.relationshipShape.',
          )}
          <small>拖动联系线的文字或两个圆形控制点可以改变弧度。</small>
          <Button
            className="outline wide"
            onClick={() =>
              e.change((sheet) => {
                const rel = sheet.relationships?.find((r) => r.id === item.id)
                if (rel) delete rel.controlPoints
              })
            }
          >
            重置弧度
          </Button>
        </>
      )}
      {item.class === 'boundary' && (
        <>
          {selectOptions(
            '外框形状',
            'shape-class',
            style.properties['shape-class']?.split('.').at(-1) ?? 'roundedRect',
            { roundedRect: '圆角矩形', rect: '矩形', ellipse: '椭圆', cloud: '云朵' },
            'org.xmind.boundaryShape.',
          )}
          <Row title="填充颜色">
            <button className="text-btn" onClick={() => set('svg:fill', 'none')}>
              无填充
            </button>
            <input
              aria-label="填充颜色"
              type="color"
              value={color(style.fill, '#F3F6FF').slice(0, 7)}
              onChange={(ev) => set('svg:fill', ev.target.value)}
            />
          </Row>
          <Row title="填充不透明度">
            <input
              type="range"
              aria-label="填充不透明度"
              min={0}
              max={1}
              step={0.05}
              value={style.opacity}
              onChange={(ev) => set('svg:fill-opacity', ev.target.value)}
            />
          </Row>
        </>
      )}
      <Button className="outline wide danger" icon={Trash2} onClick={() => e.delete()}>
        移除{item.class === 'boundary' ? '外框' : item.class === 'summary' ? '概要' : '联系'}
      </Button>
    </Section>
  )
}
const labels: Record<Exclude<Panel, null>, string> = {
  map: '画布',
  style: '样式',
  markers: '标记',
  info: '主题详情',
  task: '任务',
  comments: '协作评论',
  ai: 'AI 助手',
  relation: '格式',
}
export function Inspector({ ai }: { ai?: ReactNode }) {
  const s = useSession(),
    panel = s.panel,
    t = selected(s)
  if (!panel || s.zen) return null
  const format = panel === 'map' || panel === 'style'
  return (
    <>
      <button aria-label="收起侧边栏" className="side-shade" onClick={() => e.panel(null)} />
      <aside className={'inspector ' + (panel === 'ai' ? 'ai-panel' : '')}>
        <header className="panel-head">
          {format ? (
            <div className="panel-tabs">
              {(['map', 'style'] as const).map((k) => (
                <button key={k} className={panel === k ? 'active' : ''} onClick={() => e.panel(k)}>
                  {labels[k]}
                </button>
              ))}
            </div>
          ) : (
            <h2>{labels[panel]}</h2>
          )}
          <Button icon={X} tip="关闭面板" size={17} onClick={() => e.panel(null)} />
        </header>
        <div className="inspector-body" key={panel}>
          {panel !== 'map' && panel !== 'relation' && (
            <div className="inspector-target">
              <span>{s.ids.length > 1 ? '已选 ' + s.ids.length + ' 个主题' : t.title || '未命名主题'}</span>
            </div>
          )}
          {panel === 'map' ? (
            <MapPanel />
          ) : panel === 'style' ? (
            <StylePanel />
          ) : panel === 'markers' ? (
            <Markers t={t} />
          ) : panel === 'info' ? (
            <InfoPanel t={t} />
          ) : panel === 'task' ? (
            <TaskPanel t={t} />
          ) : panel === 'comments' ? (
            <Comments key={t.id} t={t} />
          ) : panel === 'relation' && s.decor ? (
            <DecorationPanel itemId={s.decor} />
          ) : panel === 'ai' ? (
            ai
          ) : null}
        </div>
      </aside>
    </>
  )
}
