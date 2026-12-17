import { useMemo, useState } from 'react'
import {
  TextCursorInput,
  Paintbrush,
  ClipboardPaste,
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  ChevronDown,
  ChevronUp,
  Italic,
  Minus,
  Plus,
  RefreshCcw,
  Strikethrough,
  Underline,
} from 'lucide-react'
import { editor as e, useSession, getSheet, selected, lookup } from '../core/editor'
import { type Connector, type Topic, clamp, freeLayoutFor, structureOf } from '../core/model'
import {
  type Shape,
  connectors,
  designOf,
  fonts,
  getTheme,
  lookFor,
  palette,
  shapes,
  themes,
} from '../core/design'
import { children, pathTo } from '../core/tree'
import { Button, ColorPicker, Row, Section, StructureMenu, ThemePreview, Toggle } from './common'
import { patterns } from '../core/decoration'
import {
  hasNumbering,
  setNumbering,
  numberStyles,
  type NumberStyle,
  numberStyle,
  setBranchStyle,
  patternStyle,
  setTopicNumber,
  extension,
  NUMBER,
} from '../core/extensions'

const linePaths: Record<Connector, string> = {
  curve: 'M2 18 C20 18 10 4 28 4',
  bight: 'M2 18 Q8 3 28 4',
  tapered: 'M2 16 C20 18 10 4 28 4 C10 4 20 18 2 20Z',
  fold: 'M2 18L17 4H28',
  roundedFold: 'M2 18L13 7Q16 4 19 4H28',
  straight: 'M2 18L28 4',
  elbow: 'M2 18H15V4H28',
  rounded: 'M2 18H9Q15 18 15 12V10Q15 4 21 4H28',
}
function LineTypes({ value, select }: { value: Connector; select: (v: Connector) => void }) {
  return (
    <div className="seg line-types">
      {(Object.keys(connectors) as Connector[]).map((k) => (
        <button
          key={k}
          title={connectors[k][0]}
          aria-label={connectors[k][0]}
          aria-pressed={value === k}
          className={value === k ? 'active' : ''}
          onClick={() => select(k)}
        >
          <svg
            width="29"
            height="21"
            viewBox="0 0 30 22"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.9}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d={linePaths[k]} />
          </svg>
        </button>
      ))}
    </div>
  )
}
export function MapPanel() {
  const s = useSession(),
    sheet = getSheet(s)
  const d = designOf(sheet)
  const [more, setMore] = useState(false)
  return (
    <>
      <Section title="结构">
        <StructureMenu value={structureOf(sheet.rootTopic)} change={(kind) => e.structure(kind)} />
      </Section>
      <Section
        title="主题风格"
        option={
          <button className="text-btn muted" onClick={() => setMore(!more)}>
            {more ? '收起' : '全部'}
            {more ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        }
      >
        {(sheet.theme || d.native) && (
          <Button
            className="outline wide"
            active={d.theme === 'original'}
            onClick={() =>
              e.setDesign({
                theme: undefined,
                branchColors: undefined,
                centerColor: undefined,
                font: undefined,
                line: undefined,
                lineWidth: undefined,
                rainbow: undefined,
                background: undefined,
              })
            }
          >
            原文件风格{d.theme === 'original' && <Check size={15} />}
          </Button>
        )}
        <div className="theme-grid">
          {themes.slice(0, more ? themes.length : 6).map((t) => (
            <button
              key={t.key}
              onClick={() =>
                e.setDesign({
                  theme: t.key,
                  background: undefined,
                  branchColors: undefined,
                  centerColor: undefined,
                })
              }
              className={'theme' + (d.theme === t.key ? ' active' : '')}
              aria-pressed={d.theme === t.key}
            >
              <span className="theme-thumb" style={{ background: t.background }}>
                <ThemePreview theme={t.key} />
                {d.theme === t.key && (
                  <i>
                    <Check size={11} strokeWidth={3} />
                  </i>
                )}
              </span>
              <span>{t.title}</span>
            </button>
          ))}
        </div>
      </Section>
      <Section title="分支线">
        <LineTypes value={d.line} select={(line) => e.setDesign({ line })} />
        <Toggle label="彩虹分支" checked={d.rainbow} change={(rainbow) => e.setDesign({ rainbow })} />
        <Toggle label="自动平衡" checked={d.balance} change={(balance) => e.setDesign({ balance })} />
      </Section>
      <Section title="画布背景">
        <ColorPicker
          value={d.colors.background}
          label="背景色"
          colors={['#FFFFFF', '#F3F5FA', '#F9F3E8', '#E9F6EF', '#EDF3FF', '#1D263A']}
          change={(background) => e.setDesign({ background })}
        />
        <Toggle label="显示任务详情" checked={d.showTasks} change={(showTasks) => e.setDesign({ showTasks })} />
        <Toggle label="显示点阵" checked={d.dots} change={(dots) => e.setDesign({ dots })} />
      </Section>
      <Section
        title="配色与字体"
        option={
          <button
            className="text-btn"
            onClick={() => e.setDesign({ centerColor: undefined, branchColors: undefined, font: undefined })}
          >
            还原
          </button>
        }
      >
        <Row title="中心颜色">
          <input
            type="color"
            aria-label="中心颜色"
            value={d.colors.root.slice(0, 7)}
            onChange={(ev) => e.setDesign({ centerColor: ev.target.value })}
          />
        </Row>
        <Row title="分支颜色">
          <div className="branch-colors">
            {d.colors.colors.slice(0, 6).map((c, i) => (
              <input
                key={i}
                type="color"
                aria-label={'分支颜色 ' + (i + 1)}
                value={c.slice(0, 7)}
                onChange={(ev) => {
                  const colors = [...d.colors.colors]
                  colors[i] = ev.target.value
                  e.setDesign({ branchColors: colors })
                }}
              />
            ))}
          </div>
        </Row>
        <Row title="全局字体">
          <select
            aria-label="全局字体"
            value={d.font ?? '系统默认'}
            onChange={(ev) => e.setDesign({ font: ev.target.selectedIndex ? ev.target.value : undefined })}
          >
            {fonts.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </Row>
      </Section>
      <Section title="布局">
        {freeLayoutFor(sheet.rootTopic) && (
          <>
            <Toggle label="自由布局" checked={sheet.topicPositioning === 'free'} change={(v) => e.freeLayout(v)} />
            {sheet.topicPositioning === 'free' && (
              <>
                <small>将分支拖到空白处可固定位置。按住 Alt 拖出可转为自由主题。</small>
                <Button
                  className="outline wide"
                  size={15}
                  icon={RefreshCcw}
                  onClick={() => e.freeLayout(true, true)}
                >
                  清除固定位置
                </Button>
              </>
            )}
          </>
        )}
        <Toggle label="紧凑排列" checked={d.compact} change={(compact) => e.setDesign({ compact })} />
        <Row title="主题间距">
          <input
            type="range"
            min=".5"
            max="2"
            step=".1"
            aria-label="主题间距"
            value={d.spacing}
            onChange={(ev) => e.setDesign({ spacing: Number(ev.target.value) })}
          />
          <span className="small-num">{Math.round(d.spacing * 100)}%</span>
        </Row>
        <Row title="线条粗细">
          <input
            type="range"
            min="1"
            max="7"
            aria-label="线条粗细"
            value={d.lineWidth}
            onChange={(ev) => e.setDesign({ lineWidth: Number(ev.target.value) })}
          />
          <span className="small-num">{d.lineWidth} px</span>
        </Row>
        <Button
          className="outline wide"
          icon={RefreshCcw}
          size={15}
          onClick={() =>
            e.setDesign({
              theme: d.theme === 'original' ? undefined : d.theme,
              branchColors: undefined,
              centerColor: undefined,
              font: undefined,
              line: 'curve',
              lineWidth: 3,
              spacing: 1,
              dots: true,
              rainbow: true,
              compact: false,
              showTasks: false,
              background: getTheme(d.theme).background,
              balance: true,
            })
          }
        >
          恢复风格默认设置
        </Button>
      </Section>
    </>
  )
}
function shapeSample(kind: Shape) {
  switch (kind) {
    case 'circle':
      return <circle cx="16" cy="12" r="9.5" />
    case 'doubleLine':
      return <path d="M4 17H28M4 21H28M12 4H20M16 4V13" />
    case 'parallelogram':
      return <path d="M8 4H30L24 20H2Z" />
    case 'roundedHexagon':
      return (
        <path d="M10 4H22Q24 4 26 7L28 10Q30 12 28 14L26 17Q24 20 22 20H10Q8 20 6 17L4 14Q2 12 4 10L6 7Q8 4 10 4Z" />
      )
    case 'corner':
      return <path d="M3 4H22L29 11V20H3ZM22 4V11H29" />
    case 'stack':
      return <path d="M3 8H24V21H3ZM6 5H27V18M9 2H30V15" />
    case 'elliptic':
      return <path d="M4 6Q16 2 28 6V18Q16 22 4 18Z" />
    case 'cloud':
      return <path d="M8 19C1 20 0 9 6 9Q7 3 14 5C18 0 25 3 25 8C32 8 31 20 25 19Z" />
    case 'ellipse':
      return <ellipse cx="16" cy="12" rx="13" ry="9" />
    case 'diamond':
      return <path d="M16 2L30 12L16 22L2 12Z" />
    case 'hexagon':
      return <path d="M8 4H24L30 12L24 20H8L2 12Z" />
    case 'line':
      return <path d="M4 19H28M12 5H20M16 5V15" />
    case 'plain':
      return <path d="M10 5H22M16 5V19M13 19H19" />
    default:
      return <rect x="3" y="4" width="26" height="16" rx={kind === 'pill' ? 8 : kind === 'round' ? 4 : 0} />
  }
}
function computed(topic: Topic) {
  const root = e.sheet.rootTopic,
    d = designOf(e.sheet),
    idx = lookup(root)
  const path = pathTo(idx, topic.id)
  const main = idx.get(path[1]?.id)?.index ?? 0
  let current = lookFor(root, d, 0, 0)
  for (let i = 1; i < path.length; i++)
    current = lookFor(path[i], d, i, main, i > 1 ? current.line : undefined, idx.get(path[i].id)?.group)
  return current
}
function NumberingPanel({ t }: { t: Topic }) {
  const current = e.index.get(t.id)
  const parent = current?.group === 'attached' ? current.parent : undefined
  const ext = extension(t, NUMBER)?.content
  const pattern = patternStyle(ext?.pattern)
  const start = typeof ext?.fixedIndex === 'number' ? ext.fixedIndex + 1 : undefined
  const update = (style?: NumberStyle, tiered = !!ext?.tiered, first?: number) => {
    const ids = e.ids.filter((k) => e.index.get(k)?.group === 'attached')
    e.update((node) => setTopicNumber(node, style, tiered, first), ids)
  }
  const styles = Object.entries(numberStyles).map(([value, label]) => (
    <option key={value} value={value}>
      {label}
    </option>
  ))
  return (
    <Section title="分支编号">
      {parent && (
        <>
          <Row title="本主题编号">
            <select
              className="decor-select"
              aria-label="本主题编号"
              value={pattern ?? ''}
              onChange={(ev) =>
                update(ev.target.value ? (ev.target.value as NumberStyle) : undefined, !!ext?.tiered, start)
              }
            >
              <option value="">跟随上级</option>
              {styles}
            </select>
          </Row>
          {pattern && (
            <>
              <Toggle
                label="包含上级编号"
                checked={!!ext?.tiered}
                change={(value) => update(pattern, value, start)}
              />
              <Toggle
                label="指定起始序号"
                checked={start != null}
                change={(value) => update(pattern, !!ext?.tiered, value ? 1 : undefined)}
              />
              {start != null && (
                <Row title="从此序号开始">
                  <input
                    aria-label="起始序号"
                    className="decor-select"
                    type="number"
                    min={1}
                    max={9999}
                    key={t.id + '-' + start}
                    defaultValue={start}
                    onBlur={(ev) => {
                      const n = Math.round(clamp(Number(ev.target.value) || 1, 1, 9999))
                      ev.target.value = String(n)
                      if (n !== start) update(pattern, !!ext?.tiered, n)
                    }}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter') ev.currentTarget.blur()
                    }}
                  />
                </Row>
              )}
              <Button
                size={14}
                className="outline wide"
                onClick={() =>
                  e.update(
                    (node) => setTopicNumber(node, pattern, !!ext?.tiered, node.id === t.id ? start : undefined),
                    children(parent).map((n) => n.id),
                  )
                }
              >
                应用到同级主题
              </Button>
            </>
          )}
        </>
      )}
      <Toggle label="子主题编号" checked={hasNumbering(t)} change={(v) => e.update((n) => setNumbering(n, v))} />
      {hasNumbering(t) && (
        <>
          <Row title="编号格式">
            <select
              className="decor-select"
              aria-label="子主题编号格式"
              value={
                numberStyle(t) ?? patternStyle(extension(children(t)[0] ?? t, NUMBER)?.content.pattern) ?? 'arabic'
              }
              onChange={(ev) => e.update((n) => setBranchStyle(n, ev.target.value as NumberStyle))}
            >
              {styles}
            </select>
          </Row>
          {t.numbering && (
            <Toggle
              label="子级继承上级编号"
              checked={t.numbering.prependingNumbers !== 'none'}
              change={(inherit) =>
                e.update((n) => {
                  if (!n.numbering) setBranchStyle(n, 'arabic')
                  if (inherit) delete n.numbering!.prependingNumbers
                  else n.numbering!.prependingNumbers = 'none'
                  for (const child of children(n)) {
                    const custom = extension(child, NUMBER)
                    if (custom) custom.content.tiered = inherit
                  }
                })
              }
            />
          )}
        </>
      )}
    </Section>
  )
}
export function StylePanel() {
  const s = useSession(),
    t = selected(s)
  const l = useMemo(() => computed(t), [s.doc, s.sid, t])
  const family = l.properties['fo:font-family'] || designOf(e.sheet).font
  const toggleDec = (underline: boolean, strike: boolean) =>
    [underline ? 'underline' : '', strike ? 'line-through' : ''].join(' ').trim() || 'none'
  const size = (n: number) => e.format({ 'fo:font-size': clamp(n, 8, 88) + 'pt' }, 'size:' + e.ids.join(','))
  return (
    <>
      <Section
        title={s.ids.length > 1 ? '已选 ' + s.ids.length + ' 个主题' : '文字'}
        option={
          <button
            className="text-btn"
            onClick={() =>
              e.update((node) => {
                delete node.style
                delete node.customWidth
              })
            }
          >
            重置样式
          </button>
        }
      >
        <div className="row">
          <Button className="outline grow" icon={Paintbrush} size={14} onClick={e.copyFormat}>
            复制样式
          </Button>
          <Button
            className="outline grow"
            icon={ClipboardPaste}
            size={14}
            onClick={e.pasteFormat}
            disabled={!e.brush}
          >
            粘贴样式
          </Button>
        </div>
        <Button
          className="outline wide"
          size={15}
          icon={TextCursorInput}
          disabled={s.ids.length > 1 || s.readonly}
          onClick={() => e.show('richTitle')}
        >
          编辑局部文字样式
        </Button>
        <div className="row font-controls">
          <select
            aria-label="字体"
            value={family ?? '系统默认'}
            onChange={(ev) =>
              e.format({ 'fo:font-family': ev.target.selectedIndex ? ev.target.value : undefined })
            }
          >
            {fonts.map((f) => (
              <option key={f}>{f}</option>
            ))}
            {family && !fonts.includes(family) && <option>{family}</option>}
          </select>
          <div className="step-input">
            <Button icon={Minus} size={12} tip="减小字号" onClick={() => size(l.size - 1)} />
            <input
              key={t.id + '-' + l.size}
              type="number"
              min="8"
              max="88"
              defaultValue={l.size}
              aria-label="字号"
              onBlur={(ev) => size(Number(ev.target.value) || l.size)}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter') ev.currentTarget.blur()
              }}
            />
            <Button icon={Plus} size={12} tip="增大字号" onClick={() => size(l.size + 1)} />
          </div>
        </div>
        <div className="type-controls">
          <Button
            icon={Bold}
            size={16}
            tip="加粗"
            active={l.bold}
            onClick={() => e.format({ 'fo:font-weight': l.bold ? 'normal' : 'bold' })}
          />
          <Button
            icon={Italic}
            size={16}
            tip="斜体"
            active={l.italic}
            onClick={() => e.format({ 'fo:font-style': l.italic ? 'normal' : 'italic' })}
          />
          <Button
            icon={Underline}
            size={16}
            tip="下划线"
            active={l.underline}
            onClick={() => e.format({ 'fo:text-decoration': toggleDec(!l.underline, l.strike) })}
          />
          <Button
            icon={Strikethrough}
            size={16}
            tip="删除线"
            active={l.strike}
            onClick={() => e.format({ 'fo:text-decoration': toggleDec(l.underline, !l.strike) })}
          />
          {[AlignLeft, AlignCenter, AlignRight].map((Icon, i) => (
            <Button
              key={i}
              icon={Icon}
              tip={['左对齐', '居中', '右对齐'][i]}
              size={16}
              active={l.align === ['left', 'center', 'right'][i]}
              onClick={() => e.format({ 'fo:text-align': ['left', 'center', 'right'][i] })}
            />
          ))}
        </div>
        <ColorPicker
          label="文字颜色"
          value={l.text}
          colors={palette}
          change={(c) => e.format({ 'fo:color': c }, 'text:' + t.id)}
        />
      </Section>
      <Section title="形状">
        <div className="shapes">
          {(Object.keys(shapes) as Shape[]).map((k) => (
            <button
              key={k}
              aria-label={shapes[k][0]}
              className={k === l.shape ? 'active' : ''}
              title={shapes[k][0]}
              onClick={() => e.format({ 'shape-class': shapes[k][1] })}
            >
              <svg
                viewBox="0 0 32 24"
                width="32"
                height="24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.6}
                strokeLinejoin="round"
                strokeLinecap="round"
              >
                {shapeSample(k)}
              </svg>
            </button>
          ))}
        </div>
        <Row title="填充颜色">
          <button className="text-btn" onClick={() => e.format({ 'svg:fill': 'none' })}>
            无填充
          </button>
        </Row>
        <ColorPicker
          label="填充颜色"
          value={l.fill}
          colors={palette}
          change={(c) => e.format({ 'svg:fill': c, 'svg:opacity': '1' }, 'fill:' + t.id)}
        />
        <Row title="边框">
          <select
            aria-label="边框"
            value={Math.round(l.stroke)}
            onChange={(ev) => e.format({ 'border-line-width': ev.target.value + 'pt' })}
          >
            {[0, 1, 2, 3, 4, 5, 6].map((v) => (
              <option value={v} key={v}>
                {v ? v + ' px' : '无边框'}
              </option>
            ))}
          </select>
          <input
            type="color"
            aria-label="边框颜色"
            value={l.border}
            onChange={(ev) =>
              e.format(
                { 'border-line-color': ev.target.value, 'border-line-width': (l.stroke || 1) + 'pt' },
                'border:' + t.id,
              )
            }
          />
        </Row>
        <Row title="边框线型">
          <select
            className="decor-select"
            aria-label="边框线型"
            value={l.properties['border-line-pattern'] ?? 'solid'}
            onChange={(ev) => e.format({ 'border-line-pattern': ev.target.value })}
          >
            {Object.entries(patterns).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Row>
        <Row title="填充不透明度">
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            aria-label="填充不透明度"
            value={l.opacity}
            onChange={(ev) => e.format({ 'svg:fill-opacity': ev.target.value }, 'opacity:' + t.id)}
          />
        </Row>
        <Row title="换行宽度">
          <input
            type="range"
            min="60"
            max="600"
            step="10"
            value={t.customWidth ?? 220}
            onChange={(ev) =>
              e.update(
                (n) => {
                  n.customWidth = Number(ev.target.value)
                },
                e.ids,
                'width:' + t.id,
              )
            }
          />
          <button
            className="text-btn"
            onClick={() =>
              e.update((n) => {
                delete n.customWidth
              })
            }
          >
            自动
          </button>
        </Row>
      </Section>
      <Section title="分支">
        <LineTypes value={l.branch} select={(v) => e.format({ 'line-class': connectors[v][1] })} />
        <ColorPicker
          label="线条颜色"
          colors={palette}
          value={l.line}
          change={(line) => e.format({ 'line-color': line }, 'line:' + t.id)}
        />
        <Row title="分支线宽">
          <input
            type="range"
            min={0.5}
            max={14}
            step={0.5}
            aria-label="分支线宽"
            value={l.weight}
            onChange={(ev) => e.format({ 'line-width': ev.target.value + 'pt' }, 'branchWeight:' + t.id)}
          />
        </Row>
        <Row title="分支线型">
          <select
            className="decor-select"
            aria-label="分支线型"
            value={l.properties['line-pattern'] ?? 'solid'}
            onChange={(ev) => e.format({ 'line-pattern': ev.target.value })}
          >
            {Object.entries(patterns).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Row>

        <StructureMenu value={structureOf(t)} change={(kind) => e.structure(kind, t.id)} />
      </Section>
      <NumberingPanel t={t} />
    </>
  )
}
