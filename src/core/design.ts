import { clamp, type Connector, type Design, type Properties, type Sheet, type Topic } from './model'

export interface Theme {
  key: string
  title: string
  background: string
  root: string
  ink: string
  colors: string[]
  mode: 'soft' | 'solid' | 'outline' | 'minimal' | 'night'
}
export const themes: Theme[] = [
  {
    key: 'aurora',
    title: '晴空',
    background: '#FFFFFF',
    root: '#4965EE',
    ink: '#27354C',
    colors: ['#437CF0', '#9664E8', '#E75B8A', '#F29439', '#12AD86', '#19A7CA'],
    mode: 'soft',
  },
  {
    key: 'forest',
    title: '森屿',
    background: '#F7FBF8',
    root: '#166357',
    ink: '#234844',
    colors: ['#28967F', '#5AAE6D', '#D2A146', '#ED8764', '#56A8B2', '#83AA50'],
    mode: 'solid',
  },
  {
    key: 'dusk',
    title: '日落',
    background: '#FFFBF5',
    root: '#EC7750',
    ink: '#633E34',
    colors: ['#F2834D', '#DE5E73', '#B86B91', '#E8AC3E', '#C57958', '#F49D71'],
    mode: 'soft',
  },
  {
    key: 'ink',
    title: '墨线',
    background: '#FFFFFF',
    root: '#293647',
    ink: '#263345',
    colors: ['#465365', '#6C7C90', '#64748B', '#64748B', '#6C7C90', '#465365'],
    mode: 'minimal',
  },
  {
    key: 'lilac',
    title: '紫藤',
    background: '#FCFAFF',
    root: '#8053D8',
    ink: '#413859',
    colors: ['#9965E3', '#CF70B2', '#BC8AE6', '#7772D6', '#856BD2', '#6377CD'],
    mode: 'outline',
  },
  {
    key: 'night',
    title: '星夜',
    background: '#192235',
    root: '#536CE4',
    ink: '#EEF2FC',
    colors: ['#7CA7FF', '#BE99F9', '#FA92B9', '#FFC77F', '#44D8AD', '#63D1EA'],
    mode: 'night',
  },
  {
    key: 'ocean',
    title: '深海',
    background: '#F6FAFF',
    root: '#16418A',
    ink: '#153054',
    colors: ['#2765C1', '#328BCB', '#288A9B', '#2857A4', '#597DDE', '#1660A6'],
    mode: 'solid',
  },
  {
    key: 'berry',
    title: '浆果',
    background: '#FFFBFC',
    root: '#B44067',
    ink: '#553549',
    colors: ['#C5466C', '#DB6752', '#D49B35', '#AB6A93', '#7F5FAB', '#CC6E81'],
    mode: 'outline',
  },
]
export const palette = [
  '#20293B',
  '#657389',
  '#BFC7D6',
  '#FFFFFF',
  '#E24D5B',
  '#F3833C',
  '#F2BB3F',
  '#27AA79',
  '#0FA7C4',
  '#4165EF',
  '#8654DE',
  '#E365A1',
]
export type Shape =
  | 'round'
  | 'rect'
  | 'pill'
  | 'ellipse'
  | 'line'
  | 'plain'
  | 'diamond'
  | 'hexagon'
  | 'circle'
  | 'doubleLine'
  | 'parallelogram'
  | 'roundedHexagon'
  | 'corner'
  | 'stack'
  | 'elliptic'
  | 'cloud'
export const shapes: Record<Shape, [string, string]> = {
  round: ['圆角矩形', 'org.xmind.topicShape.roundedRect'],
  rect: ['矩形', 'org.xmind.topicShape.rect'],
  pill: ['胶囊', 'org.xmind.topicShape.pill'],
  ellipse: ['椭圆', 'org.xmind.topicShape.ellipse'],
  line: ['下划线', 'org.xmind.topicShape.underline'],
  plain: ['无边框', 'org.xmind.topicShape.noBorder'],
  diamond: ['菱形', 'org.xmind.topicShape.diamond'],
  hexagon: ['六边形', 'org.xmind.topicShape.hexagon'],
  circle: ['圆形', 'org.xmind.topicShape.circle'],
  doubleLine: ['双下划线', 'org.xmind.topicShape.doubleunderline'],
  parallelogram: ['平行四边形', 'org.xmind.topicShape.parallelogram'],
  roundedHexagon: ['圆角六边形', 'org.xmind.topicShape.roundedhexagon'],
  corner: ['折角', 'org.xmind.topicShape.singlebreakangle'],
  stack: ['堆叠', 'org.xmind.topicShape.stack'],
  elliptic: ['弧边矩形', 'org.xmind.topicShape.ellipticrectangle'],
  cloud: ['云朵', 'org.xmind.topicShape.cloud'],
}
export const connectors: Record<Connector, [string, string]> = {
  curve: ['曲线', 'org.xmind.branchConnection.curve'],
  elbow: ['折线', 'org.xmind.branchConnection.elbow'],
  rounded: ['圆角折线', 'org.xmind.branchConnection.roundedElbow'],
  straight: ['直线', 'org.xmind.branchConnection.straight'],
  bight: ['弧线', 'org.xmind.branchConnection.bight'],
  fold: ['单折线', 'org.xmind.branchConnection.fold'],
  roundedFold: ['圆角单折线', 'org.xmind.branchConnection.roundedfold'],
  tapered: ['渐细曲线', 'org.xmind.branchConnection.tapered'],
}
export function color(value: unknown, fallback: string) {
  return typeof value === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value) ? value : fallback
}
function rgb(value: string) {
  const hex =
    value.length === 4
      ? value
          .slice(1)
          .split('')
          .map((v) => v + v)
          .join('')
      : value.slice(1, 7)
  return [0, 2, 4].map((n) => parseInt(hex.slice(n, n + 2), 16))
}
export function mix(base: string, over: string, fraction: number) {
  const a = rgb(base),
    b = rgb(over)
  return (
    '#' +
    a
      .map((v, i) =>
        Math.round(v * (1 - fraction) + b[i] * fraction)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  )
}
export function dark(bg: string) {
  const [r, g, b] = rgb(bg)
  return r * 0.299 + g * 0.587 + b * 0.114 < 142
}
export const getTheme = (key?: string) => themes.find((t) => t.key === key) ?? themes[0]
export function mapTheme(sheet: Sheet) {
  const result: Record<string, Properties> = {}
  if (!sheet.theme || sheet.zt?.theme) return result
  for (const key of [
    'map',
    'sheet',
    'importantTopic',
    'minorTopic',
    'expiredTopic',
    'level1Topic',
    'level2Topic',
    'level3Topic',
    'centralTopic',
    'mainTopic',
    'subTopic',
    'floatingTopic',
    'summaryTopic',
    'calloutTopic',
    'boundary',
    'summary',
    'relationship',
  ]) {
    const p = (sheet.theme[key] as { properties?: Properties } | undefined)?.properties
    if (p && typeof p === 'object')
      result[key] = Object.fromEntries(
        Object.entries(p)
          .filter(([, v]) => (typeof v === 'string' || Number.isFinite(v)) && v !== 'inherited' && v !== 'inherit')
          .map(([key, v]) => [key, String(v)]),
      )
  }
  return result
}
export const connectorOf = (value?: string) =>
  (Object.keys(connectors) as Connector[]).find((k) => connectors[k][1].toLowerCase() === value?.toLowerCase()) ??
  (value?.toLowerCase().endsWith('.roundedelbow') ? 'rounded' : undefined)
export function numeric(value: unknown, fallback: number, min = 0, max = 2000) {
  if (typeof value !== 'string' && typeof value !== 'number') return fallback
  const n = parseFloat(String(value))
  return Number.isFinite(n) ? clamp(n, min, max) : fallback
}
export function opacity(value: unknown, fallback = 1) {
  if (typeof value === 'string' && value.endsWith('%')) return numeric(value, fallback * 100, 0, 100) / 100
  return numeric(value, fallback, 0, 1)
}
export function dashPattern(value?: string, width = 1, fallback?: string) {
  const size = Math.max(0.7, Math.min(4, width * 0.65))
  switch (value?.split('.').at(-1)?.toLowerCase()) {
    case 'solid':
    case 'none':
      return undefined
    case 'dot':
    case 'dotted':
      return [0.1, 3.5].map((n) => n * size).join(' ')
    case 'dash':
    case 'dashed':
      return [5, 4].map((n) => n * size).join(' ')
    case 'dashdot':
    case 'dash-dot':
      return [6, 4, 0.25, 4].map((n) => n * size).join(' ')
    case 'dashdotdot':
    case 'dash-dot-dot':
      return [6, 4, 0.25, 4, 0.25, 4].map((n) => n * size).join(' ')
    default:
      return fallback
  }
}
export function fontWeight(value: unknown, fallback = 400) {
  if (value === 'bold' || value === 'bolder') return 700
  if (value === 'normal' || value === 'regular') return 400
  if (value === 'medium') return 500
  if (value === 'semibold') return 600
  return numeric(value, fallback, 100, 900)
}
export function designOf(sheet: Sheet): Design & {
  native: boolean
  autoTasks: boolean
  lineOverride?: Connector
  widthOverride?: number
  colors: Theme
  source: Record<string, Properties>
} {
  const settings = sheet.zt
  const source = mapTheme(sheet)
  const native = !settings?.theme
  const colors = getTheme(settings?.theme)
  const raw = { ...source.sheet, ...source.map, ...sheet.style?.properties }
  const bg = color(settings?.background, color(raw['svg:fill'], colors.background))
  const multi = raw['multi-line-colors']
  const custom = Array.isArray(settings?.branchColors) ? settings.branchColors : []
  const branchColors = (custom.length ? custom : (multi?.split(/[\s,]+/) ?? []))
    .map((c) => color(c, ''))
    .filter(Boolean)
    .slice(0, 24)
  const root = color(
    settings?.centerColor,
    color(source.centralTopic?.['svg:fill'], native ? '#4051B5' : colors.root),
  )
  const theme = native ? 'original' : colors.key
  const palette = branchColors.length
    ? branchColors
    : native && !settings?.rainbow
      ? [color(source.centralTopic?.['line-color'], dark(bg) ? '#E8E8E8' : '#333333')]
      : colors.colors
  const ink = color(
    source.subTopic?.['fo:color'],
    native
      ? dark(bg)
        ? '#F5F5F5'
        : '#333333'
      : dark(bg) !== dark(colors.background)
        ? dark(bg)
          ? '#EEF2FC'
          : '#27354C'
        : colors.ink,
  )
  if (settings?.centerColor && source.centralTopic) source.centralTopic['svg:fill'] = root
  if (settings?.line || settings?.lineWidth || custom.length || settings?.font) {
    for (const role of [
      'importantTopic',
      'minorTopic',
      'expiredTopic',
      'centralTopic',
      'mainTopic',
      'subTopic',
      'floatingTopic',
      'calloutTopic',
      'summaryTopic',
    ]) {
      const p = source[role]
      if (!p) continue
      if (settings?.line) delete p['line-class']
      if (settings?.lineWidth) delete p['line-width']
      if (custom.length) delete p['line-color']
      if (settings?.font) delete p['fo:font-family']
    }
  }
  return {
    theme,
    native,
    lineOverride: settings?.line,
    widthOverride: settings?.lineWidth,
    source,
    colors: { ...colors, root, ink, background: bg, colors: palette },
    font: typeof settings?.font === 'string' ? settings.font : undefined,
    background: bg,
    line:
      settings?.line && Object.hasOwn(connectors, settings.line)
        ? settings.line
        : (connectorOf(source.centralTopic?.['line-class']) ?? 'curve'),
    rainbow: settings?.rainbow ?? (native ? branchColors.length > 0 : multi !== 'none'),
    compact: settings?.compact === true,
    dots: settings?.dots ?? !native,
    showTasks: settings?.showTasks ?? native,
    autoTasks: native && settings?.showTasks == null,
    balance: settings?.balance ?? !native,
    lineWidth: clamp(
      Number(settings?.lineWidth) || parseFloat(source.centralTopic?.['line-width']) || (native ? 2 : 3),
      1,
      8,
    ),
    spacing: clamp(Number(settings?.spacing) || 1, 0.5, 2),
  }
}
export interface Look {
  native: boolean
  properties: Properties
  fontWeight: number
  opacity: number
  radius: number
  borderDash?: string
  dash?: string
  transform?: 'uppercase' | 'lowercase' | 'capitalize'
  fill: string
  text: string
  border: string
  stroke: number
  line: string
  weight: number
  size: number
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  shape: Shape
  align: 'left' | 'center' | 'right'
  font: string
  branch: Connector
}
export type DesignState = ReturnType<typeof designOf>
export const defaultFont = 'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
export const fonts = [
  '系统默认',
  'PingFang SC',
  'Microsoft YaHei',
  'Songti SC',
  'Kaiti SC',
  'Arial',
  'Georgia',
  'Menlo',
]
export function familyName(family?: string) {
  if (!family || !/^[\p{L}\d ._-]{1,80}$/u.test(family)) return defaultFont
  const fallback = /^nevermind/i.test(family) ? '"Avenir Next", "PingFang SC", ' : ''
  return '"' + family + '", ' + fallback + defaultFont
}
export function topicStyle(t: Topic, d: DesignState, depth: number, group?: string) {
  const role =
    group === 'detached'
      ? 'floatingTopic'
      : group === 'summary'
        ? 'summaryTopic'
        : group === 'callout'
          ? 'calloutTopic'
          : depth === 0
            ? 'centralTopic'
            : depth === 1
              ? 'mainTopic'
              : 'subTopic'
  const named = [t.topicType, t.style?.name].find(
    (value) => typeof value === 'string' && /^(important|minor|expired)(Topic)?$/.test(value),
  ) as string | undefined
  const special = named ? d.source[named.endsWith('Topic') ? named : named + 'Topic'] : undefined
  const user = t.style?.properties
  const p = { ...d.source[role], ...special }
  if (user)
    for (const [k, v] of Object.entries(user))
      if (v !== 'inherit' && v !== 'inherited' && k !== '__proto__') p[k] = v
  return p
}
export function lookFor(
  t: Topic,
  d: DesignState,
  depth: number,
  mainIndex: number,
  inherited?: string,
  group?: string,
): Look {
  const { colors: theme } = d
  const p = topicStyle(t, d, depth, group)
  const root = depth === 0
  const main = depth === 1
  const line = color(p['line-color'], inherited || theme.colors[d.rainbow ? mainIndex % theme.colors.length : 0])
  const isNight = dark(theme.background)
  let shape: Shape = root || main ? 'round' : 'plain'
  let text = root ? (dark(theme.root) ? '#FFFFFF' : '#1E304A') : theme.ink
  let fill = root ? theme.root : 'none'
  let stroke = 0
  if (main && !d.native) {
    switch (theme.mode) {
      case 'solid':
        fill = mix(line, '#000000', 0.12)
        text = '#FFFFFF'
        break
      case 'outline':
        fill = theme.background
        stroke = 1.6
        text = mix(line, theme.ink, 0.46)
        shape = 'pill'
        break
      case 'minimal':
        text = theme.ink
        shape = 'line'
        break
      default:
        fill = mix(theme.background, line, isNight ? 0.19 : 0.135)
        text = mix(line, isNight ? '#FFFFFF' : '#101B38', isNight ? 0.32 : 0.31)
    }
  }
  const themed = Object.keys(d.source).length > 0
  if (d.native) {
    if (main) {
      fill = isNight ? '#454545' : '#EEEEEE'
      text = theme.ink
    }
    if (!root && !main) shape = 'line'
    if (!themed && (root || main)) stroke = numeric(p['line-width'], d.lineWidth, 0, 24)
    if (!main && !root && group === 'attached') text = theme.ink
  }
  const shapeId = p['shape-class'] || p['topic-shape-class']
  const named = (Object.keys(shapes) as Shape[]).find((k) => shapes[k][1].toLowerCase() === shapeId?.toLowerCase())
  if (named) shape = named
  else if (shapeId?.toLowerCase().endsWith('.ellipserect')) shape = 'pill'
  else if (shapeId?.toLowerCase().endsWith('.noborder') || shapeId === 'none') shape = 'plain'
  else if (p['svg:fill'] && p['svg:fill'] !== 'none' && !root && !main) shape = 'round'
  const custom = connectorOf(p['line-class'])
  const family = p['fo:font-family'] || d.font
  const bg =
    p['svg:fill'] === 'none' || p['svg:fill'] === 'transparent' || p['svg:opacity'] === '0'
      ? 'none'
      : color(p['svg:fill'], fill)
  const defaultText = d.native ? theme.ink : '#25324A'
  if (bg === 'none' && dark(theme.background) === dark(text))
    text = dark(theme.background) ? '#FFFFFF' : defaultText
  if (bg !== 'none' && p['svg:fill'] && dark(bg) === dark(text)) text = dark(bg) ? '#FFFFFF' : defaultText
  const fw = fontWeight(p['fo:font-weight'], d.native ? 400 : root || main ? 600 : 400)
  const border = p['border-line-color'] === 'none' ? 'none' : color(p['border-line-color'], line)
  stroke =
    border === 'none' || p['border-line-pattern'] === 'none' || shape === 'plain'
      ? 0
      : numeric(p['border-line-width'], stroke, 0, 40)
  const weight =
    p['line-pattern'] === 'none' || p['line-color'] === 'none'
      ? 0
      : numeric(
          p['line-width'],
          d.native
            ? root
              ? d.lineWidth
              : (d.widthOverride ?? 1)
            : root || main
              ? d.lineWidth
              : Math.max(1.4, d.lineWidth - 0.95),
          0,
          40,
        )
  const transform = p['fo:text-transform']
  return {
    native: d.native,
    properties: p,
    shape,
    opacity: opacity(p['svg:fill-opacity'] ?? p['svg:opacity']),
    radius: numeric(p['shape-corner'] ?? p['corner-radius'], d.native ? 8 : root ? 15 : main ? 11 : 7, 0, 250),
    fill: bg,
    text: color(p['fo:color'], text),
    line,
    border,
    stroke,
    weight,
    borderDash: dashPattern(p['border-line-pattern'], stroke),
    dash: dashPattern(p['line-pattern'], weight),
    size: numeric(p['fo:font-size'], d.native ? (root ? 28 : main ? 18 : 14) : root ? 23 : main ? 17 : 15, 4, 256),
    fontWeight: fw,
    bold: fw >= 600,
    italic: p['fo:font-style'] === 'italic' || p['fo:font-style'] === 'oblique',
    underline: p['fo:text-decoration']?.includes('underline') ?? false,
    strike: p['fo:text-decoration']?.includes('line-through') ?? false,
    transform:
      transform === 'uppercase' || transform === 'lowercase' || transform === 'capitalize' ? transform : undefined,
    align:
      p['fo:text-align'] === 'left'
        ? 'left'
        : p['fo:text-align'] === 'right'
          ? 'right'
          : !p['fo:text-align'] && d.native && !root
            ? 'left'
            : 'center',
    font: familyName(family),
    branch: custom ?? (d.native && !root && !d.lineOverride ? 'rounded' : d.line),
  }
}
export function nativeStyle(look: Look): Properties {
  const p: Properties = {
    'shape-class': shapes[look.shape][1],
    'fo:font-size': look.size + 'pt',
    'fo:font-weight': look.fontWeight === 400 ? 'normal' : String(look.fontWeight),
    'fo:color': look.text,
    'line-color': look.line,
    'line-width': Math.round(look.weight) + 'pt',
    'line-class': connectors[look.branch][1],
    'border-line-width': look.stroke + 'pt',
  }
  p['svg:fill'] = look.fill
  if (look.font !== defaultFont && look.font.startsWith('"')) p['fo:font-family'] = look.font.split('"')[1]
  if (look.stroke) p['border-line-color'] = look.border
  return p
}
