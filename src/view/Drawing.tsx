import { memo } from 'react'
import {
  type LucideIcon,
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  BookOpen,
  Box as BoxIcon,
  CalendarDays,
  ChartNoAxesCombined,
  Check,
  CheckCheck,
  CircleHelp,
  CodeXml,
  Coffee,
  Flag,
  Globe2,
  House,
  Lightbulb,
  Link,
  ListChecks,
  Megaphone,
  MessageCircle,
  MessagesSquare,
  NotebookPen,
  Palette,
  Paperclip,
  Plane,
  RefreshCw,
  Rocket,
  Search,
  Settings,
  Star,
  Target,
  UserRound,
  Users,
  Wallet,
  ImageOff,
  Zap,
  Heart,
  Bookmark,
  Clock,
  PenTool,
  Music,
  BriefcaseBusiness,
  MapPin,
  Camera,
  GraduationCap,
  Laptop,
  Trophy,
  Leaf,
  Puzzle,
  Folder,
  Award,
  FileText,
  CircleAlert,
} from 'lucide-react'
import { type Assets, type Topic, taskMarkers, noteOf } from '../core/model'
import { dark, defaultFont, mix } from '../core/design'
import type { Arrow } from '../core/decoration'
import { children } from '../core/tree'
import { imageURL } from '../io/assets'
import { type Scene, strokePath } from './layout'
import { type TopicBox, cx, cy, anchor, type Box, intersects } from './measure'

export const topicIcons: Record<string, LucideIcon> = {
  target: Target,
  calendar: CalendarDays,
  megaphone: Megaphone,
  rocket: Rocket,
  palette: Palette,
  chart: ChartNoAxesCombined,
  flag: Flag,
  bulb: Lightbulb,
  book: BookOpen,
  check: CheckCheck,
  settings: Settings,
  list: ListChecks,
  people: Users,
  globe: Globe2,
  box: BoxIcon,
  home: House,
  message: MessagesSquare,
  code: CodeXml,
  search: Search,
  plane: Plane,
  coffee: Coffee,
  wallet: Wallet,
  zap: Zap,
  heart: Heart,
  bookmark: Bookmark,
  clock: Clock,
  pen: PenTool,
  music: Music,
  case: BriefcaseBusiness,
  pin: MapPin,
  camera: Camera,
  school: GraduationCap,
  laptop: Laptop,
  trophy: Trophy,
  leaf: Leaf,
  puzzle: Puzzle,
  folder: Folder,
  award: Award,
  note: FileText,
  alert: CircleAlert,
}
const statusIcons: Record<string, LucideIcon> = {
  audio: Music,
  note: NotebookPen,
  link: Link,
  attachment: Paperclip,
  task: CalendarDays,
  comment: MessageCircle,
}
const statusTitles: Record<string, string> = {
  audio: '播放语音备注',
  note: '查看备注',
  link: '打开链接',
  attachment: '保存附件',
  task: '任务详情',
  comment: '查看评论',
}
const markerPalette: Record<string, string> = {
  red: '#ED555C',
  orange: '#FF9C37',
  green: '#21B77C',
  blue: '#4998F3',
  'dark-blue': '#4760C7',
  purple: '#A366EB',
  gray: '#97A1AE',
}
const priColors = ['#FA5860', '#F58B33', '#F0B431', '#30B985', '#279FC7', '#417FE5', '#9865E1']
const faces: Record<string, string> = {
  laugh: '😄',
  smile: '🙂',
  cry: '😢',
  surprise: '😯',
  angry: '😡',
  boring: '😐',
  embarrass: '😅',
}
const arrows: Record<string, LucideIcon> = {
  left: ArrowLeft,
  right: ArrowRight,
  up: ArrowUp,
  down: ArrowDown,
  'left-right': ArrowLeftRight,
  'up-down': ArrowUpDown,
  refresh: RefreshCw,
}
export function Marker({
  name,
  size = 18,
  x = 0,
  y = 0,
}: {
  name: string
  size?: number
  x?: number
  y?: number
}) {
  const [key, ...rest] = name.split('-'),
    value = rest.join('-')
  const tint = markerPalette[value] || '#73839A'
  const Icon =
    key === 'flag'
      ? Flag
      : key === 'star'
        ? Star
        : key === 'people'
          ? UserRound
          : key === 'arrow'
            ? (arrows[value] ?? ArrowRight)
            : CircleHelp
  const progress = Math.max(0, taskMarkers.indexOf(name)) / 8
  return (
    <svg x={x} y={y} width={size} height={size} viewBox="0 0 20 20" aria-label={name}>
      {key === 'priority' ? (
        <>
          <rect x="1" y="1" width="18" height="18" rx="5.6" fill={priColors[Number(value) - 1] ?? tint} />
          <text x="10" y="14" fill="white" textAnchor="middle" fontSize="12" fontWeight="700">
            {value}
          </text>
        </>
      ) : key === 'task' ? (
        <>
          <circle
            cx="10"
            cy="10"
            r="8.1"
            fill={progress === 1 ? '#22B886' : '#FFFFFF'}
            stroke={progress === 1 ? '#22B886' : '#8292AB'}
            strokeWidth="1.5"
          />
          {name === 'task-pause' ? (
            <path d="M8 6v8m4-8v8" stroke={tint} strokeWidth={2} />
          ) : progress === 1 ? (
            <Check x="3" y="3" size={14} color="white" strokeWidth="3.2" />
          ) : (
            <circle
              cx="10"
              cy="10"
              r="3.25"
              transform="rotate(-90 10 10)"
              fill="none"
              stroke="#3684E7"
              strokeWidth="6.5"
              strokeDasharray={progress * 20.42 + ' 30'}
            />
          )}
        </>
      ) : key === 'smiley' ? (
        <text y="15.8" x="10" textAnchor="middle" fontSize="15">
          {faces[value] ?? '🙂'}
        </text>
      ) : (
        <Icon
          x="1"
          y="1"
          size={18}
          color={tint}
          strokeWidth={2}
          fill={['star', 'flag', 'people'].includes(key) ? tint : 'none'}
        />
      )}
    </svg>
  )
}
function ArrowHead({
  type,
  x,
  y,
  angle,
  color,
  bg,
  width,
}: {
  type: Arrow
  x: number
  y: number
  angle: number
  color: string
  bg: string
  width: number
}) {
  if (type === 'none' || width === 0) return null
  const scale = Math.max(0.8, Math.min(3, width * 0.55))
  const open = type.endsWith('Outline')
  return (
    <g
      transform={'translate(' + x + ' ' + y + ') rotate(' + angle + ') scale(' + scale + ')'}
      fill={open ? bg : color}
      stroke={color}
      strokeWidth={1.4}
    >
      {type === 'circle' || type === 'circleOutline' ? (
        <circle cx="-4" cy="0" r="4" />
      ) : type === 'diamond' || type === 'diamondOutline' ? (
        <path d="M0 0L-6 -4L-12 0L-6 4Z" />
      ) : type === 'square' ? (
        <rect x="-8" y="-4" width="8" height="8" />
      ) : type === 'normal' ? (
        <path d="M-9 -5L0 0L-9 5" fill="none" />
      ) : type === 'bar' ? (
        <path d="M0 -5V5" fill="none" />
      ) : (
        <path d="M0 0L-9 -4L-9 4Z" />
      )}
    </g>
  )
}
function TopicShape({ b }: { b: TopicBox }) {
  const { w, h, look: l } = b
  const style = {
    fill: l.fill,
    fillOpacity: l.opacity,
    stroke: l.border,
    strokeWidth: l.stroke,
    strokeDasharray: l.borderDash,
  }
  const k = Math.min(14, w / 5, h * 0.45)
  if (l.shape === 'parallelogram')
    return <polygon points={k + ',0 ' + w + ',0 ' + (w - k) + ',' + h + ' 0,' + h} {...style} />
  if (l.shape === 'corner')
    return (
      <g>
        <path d={'M0 0H' + (w - k) + 'L' + w + ' ' + k + 'V' + h + 'H0Z'} {...style} />
        <path d={'M' + (w - k) + ' 0V' + k + 'H' + w} fill={l.text} opacity=".17" />
      </g>
    )
  if (l.shape === 'stack')
    return (
      <g>
        {[6, 3, 0].map((dx) => (
          <rect
            key={dx}
            x={dx}
            y={6 - dx}
            width={w - 6}
            height={h - 6}
            rx={2}
            {...style}
            strokeWidth={Math.max(1, l.stroke)}
            fill={l.fill === 'none' ? '#fff' : l.fill}
          />
        ))}
      </g>
    )
  if (l.shape === 'roundedHexagon')
    return (
      <path
        d={
          'M' +
          (k + 4) +
          ' 0H' +
          (w - k - 4) +
          'Q' +
          (w - k) +
          ' 0 ' +
          (w - k + 3) +
          ' 5L' +
          (w - 2) +
          ' ' +
          (h / 2 - 4) +
          'Q' +
          (w + 1) +
          ' ' +
          h / 2 +
          ' ' +
          (w - 2) +
          ' ' +
          (h / 2 + 4) +
          'L' +
          (w - k + 3) +
          ' ' +
          (h - 5) +
          'Q' +
          (w - k) +
          ' ' +
          h +
          ' ' +
          (w - k - 4) +
          ' ' +
          h +
          'H' +
          (k + 4) +
          'Q' +
          k +
          ' ' +
          h +
          ' ' +
          (k - 3) +
          ' ' +
          (h - 5) +
          'L2 ' +
          (h / 2 + 4) +
          'Q-1 ' +
          h / 2 +
          ' 2 ' +
          (h / 2 - 4) +
          'L' +
          (k - 3) +
          ' 5Q' +
          k +
          ' 0 ' +
          (k + 4) +
          ' 0Z'
        }
        {...style}
      />
    )
  if (l.shape === 'elliptic')
    return (
      <path
        d={'M0 8Q' + w / 2 + ' -8 ' + w + ' 8V' + (h - 8) + 'Q' + w / 2 + ' ' + (h + 8) + ' 0 ' + (h - 8) + 'Z'}
        {...style}
      />
    )
  if (l.shape === 'cloud')
    return (
      <svg width={w} height={h} viewBox="0 0 200 100" preserveAspectRatio="none">
        <path
          d="M25 79 C-6 79 -8 32 22 31 Q22 4 64 13 C82 -5 126 -5 140 13 Q181 3 181 34 C208 34 206 85 174 85 Q149 110 118 91 Q87 106 65 91 Q37 102 25 79Z"
          {...style}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    )
  if (l.shape === 'ellipse' || l.shape === 'circle')
    return <ellipse cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} {...style} />
  if (l.shape === 'diamond')
    return <polygon points={w / 2 + ',0 ' + w + ',' + h / 2 + ' ' + w / 2 + ',' + h + ' 0,' + h / 2} {...style} />
  if (l.shape === 'hexagon')
    return (
      <polygon
        points={
          '14,0 ' + (w - 14) + ',0 ' + w + ',' + h / 2 + ' ' + (w - 14) + ',' + h + ' 14,' + h + ' 0,' + h / 2
        }
        {...style}
      />
    )
  if (l.shape === 'line' || l.shape === 'doubleLine')
    return (
      <>
        <rect width={w} height={h} fill={l.fill} fillOpacity={l.opacity} />
        <path
          d={'M0 ' + h + 'H' + w + (l.shape === 'doubleLine' ? ' M0 ' + (h - 4) + 'H' + w : '')}
          stroke={l.border === 'none' ? l.line : l.border}
          strokeDasharray={l.borderDash}
          strokeWidth={l.stroke || Math.max(1, l.weight * (l.native ? 1 : 0.8))}
        />
      </>
    )
  const radius = l.shape === 'pill' ? h / 2 : l.shape === 'rect' || l.shape === 'plain' ? 0 : l.radius
  return <rect width={w} height={h} rx={radius} {...style} />
}
export interface Peer {
  id: string
  name: string
  color: string
  tid?: string
  x?: number
  y?: number
  sid?: string
}
interface NodeProps {
  box: TopicBox
  assets: Assets
  bg: string
  active: boolean
  highlight?: boolean
  editing: boolean
  interactive: boolean
  drop?: 'child' | 'before' | 'after'
  peer?: Peer
  faded?: boolean
  match?: boolean
}
function nodeTitle(node: Topic) {
  return node.title + (noteOf(node) ? ' · ' + noteOf(node).slice(0, 400) : '')
}
const TopicNode = memo(function TopicNode({
  box: b,
  assets,
  bg,
  active,
  highlight,
  editing,
  interactive,
  drop,
  peer,
  faded,
  match,
}: NodeProps) {
  const { node: t, look: l, w, h } = b
  const left = b.textLeft
  const top = b.contentTop
  const textTop = b.textTop
  const textY = textTop + b.textHeight / 2
  const iconSize = Math.max(18, l.size + 3)
  const Icon = t.zt?.icon && Object.hasOwn(topicIcons, t.zt.icon) ? topicIcons[t.zt.icon] : undefined
  const offset = left + (t.zt?.icon ? iconSize + 8 : 0)
  const prefix = left + b.prefix
  const textX = prefix + (l.align === 'center' ? b.textWidth / 2 : l.align === 'left' ? 0 : b.textWidth)
  const img = t.image && imageURL(t.image.src, assets)
  const folded = t.branch === 'folded'
  const num = children(t).length
  const pos = anchor({ x: 0, y: 0, w, h }, b.side)
  const ux = b.side === 'right' ? 1 : b.side === 'left' ? -1 : 0
  const uy = b.side === 'down' ? 1 : b.side === 'up' ? -1 : 0
  const tint = l.fill !== 'none' && dark(l.fill) && !dark(bg) ? '#FFFFFF' : l.line
  const selectedColor = drop === 'child' ? '#1BB582' : (peer?.color ?? '#5275FF')
  const radius = !b.depth ? 17 : b.depth === 1 ? 12 : 8
  const task = t.zt?.task,
    info = b.taskInfo
  return (
    <g
      transform={'translate(' + b.x + ' ' + b.y + ')'}
      data-node-id={interactive ? t.id : undefined}
      role={interactive ? 'treeitem' : undefined}
      aria-label={t.title}
      aria-selected={interactive ? active : undefined}
      aria-level={b.depth + 1}
      aria-expanded={num ? !folded : undefined}
      className={interactive ? 'map-topic' + (active ? ' chosen' : '') : undefined}
      opacity={faded ? 0.24 : 1}
    >
      {interactive && (
        <>
          <title>{nodeTitle(t)}</title>
          <rect className="hit" x="-4" y="-4" width={w + 8} height={h + 8} rx={radius} fill="transparent" />
        </>
      )}
      {(active || peer || drop === 'child' || highlight) && (
        <rect
          x="-4"
          y="-4"
          width={w + 8}
          height={h + 8}
          rx={radius}
          fill={selectedColor}
          fillOpacity=".065"
          stroke={selectedColor}
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
      )}
      {match && (
        <rect
          x="-2"
          y="-2"
          width={w + 4}
          height={h + 4}
          rx={radius}
          fill="#FFD768"
          fillOpacity=".45"
          stroke="#F6B600"
        />
      )}
      {!l.native && b.depth === 0 && l.shape === 'round' && l.fill !== 'none' && (
        <rect x="0" y="3" width={w} height={h} rx="15" fill={l.fill} opacity=".16" />
      )}
      <TopicShape b={b} />
      {b.picture &&
        (img ? (
          <image
            x={b.picture.x}
            y={b.picture.y}
            width={b.picture.w}
            height={b.picture.h}
            href={img}
            preserveAspectRatio="xMidYMid meet"
            data-act="image"
          />
        ) : (
          <ImageOff
            x={b.picture.x + b.picture.w / 2 - 12}
            y={b.picture.y + b.picture.h / 2 - 12}
            size={24}
            color={l.text}
          />
        ))}
      {Icon && <Icon size={iconSize} x={left} y={textY - iconSize / 2} color={tint} strokeWidth={2.05} />}
      {t.markers?.slice(0, 10).map((m, i) => (
        <g key={i} data-act={m.markerId.startsWith('task-') ? 'toggle-task' : 'marker'}>
          {interactive && (
            <rect
              x={offset + i * 22 - 2}
              y={textY - 11}
              width="21"
              height="22"
              fill="transparent"
              pointerEvents="all"
            />
          )}
          <Marker name={m.markerId} x={offset + i * 22} y={textY - 8.5} size={17} />
        </g>
      ))}
      {!editing && (
        <text
          x={textX}
          fontSize={l.size}
          fontFamily={l.font}
          fontWeight={l.fontWeight}
          fill={l.text}
          textAnchor={l.align === 'center' ? 'middle' : l.align === 'left' ? 'start' : 'end'}
          fontStyle={l.italic ? 'italic' : undefined}
          textDecoration={
            [l.underline ? 'underline' : '', l.strike ? 'line-through' : ''].join(' ').trim() || undefined
          }
          xmlSpace="preserve"
        >
          {b.lines.map((line, i) => (
            <tspan
              key={i}
              x={textX}
              y={textTop + b.lineHeight * (i + 0.5) + Math.max(l.size, b.lineHeight / 1.42) * 0.355}
            >
              {b.richLines
                ? b.richLines[i].map((style, j) => (
                    <tspan
                      key={j}
                      fontSize={style.size}
                      fontFamily={style.font}
                      fill={style.color}
                      fontWeight={style.weight}
                      fontStyle={style.italic == null ? undefined : style.italic ? 'italic' : 'normal'}
                      textDecoration={style.decoration}
                    >
                      {style.text}
                    </tspan>
                  ))
                : line}
            </tspan>
          ))}
        </text>
      )}
      {b.icons.map((name, i) => {
        const Sym = statusIcons[name]
        const title =
          name === 'note'
            ? noteOf(t)
            : name === 'task'
              ? [task?.owner, task?.due].filter(Boolean).join(' · ')
              : statusTitles[name]
        return (
          <g key={name} data-act={name}>
            <title>{title}</title>
            {interactive && (
              <rect
                x={prefix + b.textWidth + 4.5 + i * 20}
                y={textY - 11}
                width="20"
                height="22"
                fill="transparent"
                pointerEvents="all"
              />
            )}
            <Sym
              size={15}
              x={prefix + b.textWidth + 7 + i * 20}
              y={textY - 7.5}
              color={name === 'link' ? tint : l.text}
              opacity=".7"
            />
          </g>
        )
      })}
      {b.labels.map((label, i) => {
        return (
          <g key={i} transform={'translate(' + label.x + ' ' + label.y + ')'} data-act="label">
            <rect
              width={label.width}
              height={l.native ? 23 : 20}
              rx="6"
              fill={l.native ? bg : l.text}
              fillOpacity={l.native ? 1 : 0.08}
              stroke={l.native ? (dark(bg) ? '#616161' : '#DFDFDF') : 'none'}
            />
            <text
              x={label.width / 2}
              y={l.native ? 16 : 14.5}
              textAnchor="middle"
              fontSize={l.native ? 13 : 12}
              fill={l.native ? (dark(bg) ? '#D3D3D3' : '#666666') : l.text}
            >
              {label.label}
            </text>
          </g>
        )
      })}
      {info && (
        <g
          data-act="task"
          transform={'translate(' + (w - info.w) / 2 + ' ' + (top + b.innerH - b.noteHeight - info.h) + ')'}
        >
          {interactive && (
            <>
              <title>{['任务详情', task?.owner, info.caption, info.duration].filter(Boolean).join(' · ')}</title>
              <rect width={info.w} height={info.h} fill="transparent" pointerEvents="all" />
            </>
          )}
          <rect
            y={info.duration ? 14 : 10}
            width={info.w - 40}
            height="5"
            rx="2.5"
            fill={l.text}
            opacity={info.duration ? '.08' : '.14'}
          />
          <rect
            y={info.duration ? 14 : 10}
            width={((info.w - 40) * info.progress) / 100}
            height="5"
            rx="2.5"
            fill={info.paused || info.duration ? l.text : tint}
            opacity={info.duration ? '.4' : 1}
          />
          <text
            x={info.w}
            y={info.duration ? 21 : 17}
            fontSize="12"
            textAnchor="end"
            fontWeight="500"
            fill={l.text}
          >
            {info.paused ? '暂停' : info.progress + '%'}
          </text>
          {info.duration && info.badgeWidth ? (
            <g fill={l.text} fontSize={12} fontFamily={l.font}>
              <path d={'M0 32H' + info.w} stroke={l.text} strokeOpacity=".13" strokeDasharray="2 3" />
              {info.caption && (
                <text x={0} y="57">
                  {info.caption}
                </text>
              )}
              <g transform={'translate(' + (info.caption ? info.w - info.badgeWidth : 0) + ' 40)'}>
                <rect width={info.badgeWidth} height={24} rx="12" opacity=".07" />
                <text x={info.badgeWidth / 2} y={17} textAnchor="middle">
                  {info.duration}
                </text>
              </g>
            </g>
          ) : (
            info.caption && (
              <text
                x={info.w / 2}
                y="35"
                fontSize="12"
                textAnchor="middle"
                fontFamily={l.font}
                fill={l.text}
                opacity=".82"
              >
                {info.caption}
              </text>
            )
          )}
        </g>
      )}
      {b.noteLines && (
        <g data-act="note" transform={'translate(0 ' + (top + b.innerH - b.noteHeight + 6) + ')'}>
          <rect x="6" y="0" width={w - 12} height={b.noteHeight} rx="6" fill={l.text} fillOpacity=".045" />
          <line x1="9" x2={w - 9} y1="1" y2="1" stroke={l.text} strokeOpacity=".18" />
          <text x={w / 2} fill={l.text} fontFamily={l.font} fontSize="13" textAnchor="middle" opacity=".86">
            {b.noteLines.map((line, i) => (
              <tspan key={i} x={w / 2} y={19 + i * 20}>
                {line}
              </tspan>
            ))}
          </text>
        </g>
      )}
      {peer && (
        <g transform="translate(-3 -25)">
          <rect width={Math.min(160, peer.name.length * 13 + 14)} height="20" rx="5" fill={peer.color} />
          <text x="6" y="14" fill="#fff" fontSize="12">
            {peer.name.slice(0, 10)}
          </text>
        </g>
      )}
      {drop && drop !== 'child' && (
        <line
          x1={-4}
          x2={w + 4}
          y1={drop === 'before' ? -6 : h + 6}
          y2={drop === 'before' ? -6 : h + 6}
          stroke="#426DFF"
          strokeWidth="3"
          strokeLinecap="round"
        />
      )}
      {num > 0 && (interactive || folded) && (
        <g
          className={folded ? 'fold-count' : 'fold-handle'}
          data-act="fold"
          transform={'translate(' + (pos.x + ux * 15) + ' ' + (pos.y + uy * 15) + ')'}
        >
          <circle r="10.5" fill={bg} stroke={l.line} strokeWidth="1.5" />
          {folded ? (
            <text x="0" y="3.8" fill={l.line} fontSize={num > 9 ? 9 : 11} fontWeight={600} textAnchor="middle">
              {num > 99 ? '99+' : num}
            </text>
          ) : (
            <path d="M-4 0H4" stroke={l.line} strokeWidth="1.8" strokeLinecap="round" />
          )}
        </g>
      )}
      {interactive && active && !num && !editing && (
        <g
          className="add-handle"
          data-act="add"
          transform={'translate(' + (pos.x + ux * 17) + ' ' + (pos.y + uy * 17) + ')'}
        >
          <circle r="10.5" fill="#4C6BF3" stroke={bg} strokeWidth="1.5" />
          <path d="M-4 0H4M0-4V4" stroke="white" strokeWidth="1.8" strokeLinecap="round" />
        </g>
      )}
    </g>
  )
})
interface DrawingProps {
  scene: Scene
  assets: Assets
  active?: Set<string>
  editing?: string
  decoration?: string
  interactive?: boolean
  drag?: { ids: string[]; dest?: string; how?: 'child' | 'before' | 'after' }
  matches?: Set<string>
  peers?: Peer[]
  viewport?: Box
  spotlight?: Set<string>
}
export const Drawing = memo(function Drawing({
  scene,
  assets,
  active,
  editing,
  decoration,
  interactive = false,
  drag,
  matches,
  peers,
  viewport,
  spotlight,
}: DrawingProps) {
  const bg = scene.background
  const inFrame = (b: Box) => !viewport || intersects(viewport, b)
  return (
    <g fontFamily={defaultFont} strokeLinejoin="round" strokeLinecap="round">
      {scene.frames.map(
        (b, i) =>
          inFrame(b) && (
            <g key={i} data-decor={b.annotation?.id}>
              {(() => {
                const sty = b.style
                const selected = b.annotation && decoration === b.annotation.id
                const nativeHeader = sty?.native && b.header
                const header = nativeHeader ? (b.headerH ?? 0) : 0
                const border = {
                  fill: b.fill,
                  fillOpacity: sty?.opacity,
                  stroke: selected ? '#4165EF' : b.color,
                  strokeWidth: selected ? Math.max(2.5, sty?.width ?? 1.5) : (sty?.width ?? (b.cell ? 1 : 1.5)),
                  strokeDasharray: b.cell ? undefined : sty ? sty.dash : '6 4',
                }
                const x = b.x,
                  y = b.y + header,
                  w = b.w,
                  h = b.h - header
                return (
                  <>
                    {sty?.shape === 'ellipse' ? (
                      <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} {...border} />
                    ) : sty?.shape === 'cloud' ? (
                      <svg x={x} y={y} width={w} height={h} viewBox="0 0 200 100" preserveAspectRatio="none">
                        <path
                          d="M25 79 C-6 79 -8 32 22 31 Q22 4 64 13 C82 -5 126 -5 140 13 Q181 3 181 34 C208 34 206 85 174 85 Q149 110 118 91 Q87 106 65 91 Q37 102 25 79Z"
                          {...border}
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>
                    ) : (
                      <rect
                        x={x}
                        y={y}
                        width={w}
                        height={h}
                        rx={b.square ? 0 : (sty?.radius ?? (b.cell ? 8 : 13))}
                        {...border}
                      />
                    )}
                    {nativeHeader && (
                      <rect x={b.x + 8} y={b.y} width={b.headerW} height={header + 1} rx={5} fill={b.color} />
                    )}
                    {b.header && (
                      <text
                        x={b.x + (nativeHeader ? 18 : 12)}
                        y={b.y + (b.headerH ?? 28) / 2 + (sty?.fontSize ?? 13) * 0.36}
                        fill={sty?.text ?? mix(b.color, dark(bg) ? '#FFFFFF' : '#10172B', 0.32)}
                        fontFamily={sty?.font}
                        fontWeight={sty?.fontWeight ?? 600}
                        fontSize={sty?.fontSize ?? 13}
                        fontStyle={sty?.italic ? 'italic' : undefined}
                        textDecoration={sty?.underline ? 'underline' : undefined}
                      >
                        {b.header}
                      </text>
                    )}
                  </>
                )
              })()}
            </g>
          ),
      )}
      {scene.edges.map((e, i) => (
        <g key={i} data-decor={e.annotation?.id}>
          <path
            d={strokePath(e)}
            stroke={e.annotation && e.annotation.id === decoration ? '#3758F5' : e.line}
            strokeWidth={e.kind === 'tapered' ? Math.min(1, e.width) : e.width}
            strokeDasharray={e.kind === 'callout' ? '4 5' : e.dash}
            fill={e.kind === 'tapered' ? e.line : 'none'}
            opacity={spotlight?.size ? 0.4 : 1}
          />
          {e.kind === 'spine' &&
            e.via?.map((p, j) => (
              <circle key={j} cx={p.x} cy={p.y} r="5" fill={bg} stroke={e.line} strokeWidth="2.5" />
            ))}
        </g>
      ))}
      {scene.relations.map((r) => {
        const sel = decoration === r.relationship.id
        const line = sel ? '#4466FF' : r.color
        const sty = r.style,
          width = sty.width
        return (
          <g key={r.relationship.id} data-decor={r.relationship.id}>
            {interactive && <path d={r.path} fill="none" stroke="transparent" strokeWidth={15} />}
            <path
              d={r.path}
              stroke={line}
              strokeWidth={sel ? width + 1 : width}
              strokeDasharray={sty.dash}
              fill="none"
            />
            <ArrowHead
              type={sty.arrowStart}
              x={r.start.x}
              y={r.start.y}
              angle={r.startAngle}
              color={line}
              bg={bg}
              width={width}
            />
            <ArrowHead
              type={sty.arrowEnd}
              x={r.anchor.x}
              y={r.anchor.y}
              angle={r.angle}
              color={line}
              bg={bg}
              width={width}
            />
            {(r.relationship.title || sel) && (
              <g data-control={sel ? 'both' : undefined}>
                <rect
                  x={r.label.x}
                  y={r.label.y}
                  width={r.label.w}
                  height={r.label.h}
                  rx={7}
                  fill={sty.fill === 'none' ? bg : sty.fill}
                  fillOpacity={sty.opacity}
                  stroke={sty.native && !sel ? 'none' : line}
                />
                <text
                  x={cx(r.label)}
                  y={cy(r.label) + sty.fontSize * 0.36}
                  textAnchor="middle"
                  fill={sty.text}
                  fontFamily={sty.font}
                  fontSize={sty.fontSize}
                  fontWeight={sty.fontWeight}
                  fontStyle={sty.italic ? 'italic' : undefined}
                  textDecoration={sty.underline ? 'underline' : undefined}
                >
                  {r.relationship.title || '+'}
                </text>
              </g>
            )}
          </g>
        )
      })}
      {scene.nodes.map((b) => {
        const tid = b.node.id
        return (
          inFrame(b) && (
            <TopicNode
              key={tid}
              box={b}
              bg={bg}
              assets={assets}
              active={!!active?.has(tid)}
              editing={tid === editing}
              interactive={interactive}
              match={matches?.has(tid)}
              peer={peers?.find((p) => p.tid === tid)}
              drop={drag?.dest === tid ? drag.how : undefined}
              faded={drag?.ids.includes(tid) || (spotlight && !spotlight.has(tid))}
            />
          )
        )
      })}
      {interactive &&
        decoration &&
        scene.relations
          .filter((r) => r.relationship.id === decoration)
          .map((r) => (
            <g key={r.relationship.id} data-decor={r.relationship.id}>
              {r.controls.map((p, i) => {
                const a = i ? r.anchor : r.start
                return (
                  <g key={i}>
                    <line
                      x1={a.x}
                      y1={a.y}
                      x2={p.x}
                      y2={p.y}
                      stroke="#6379FD"
                      strokeDasharray="3 4"
                      pointerEvents="none"
                    />
                    <circle data-control={i} cx={p.x} cy={p.y} r="7" stroke="#4965EE" strokeWidth="2" fill="white">
                      <title>拖动调整联系线</title>
                    </circle>
                  </g>
                )
              })}
            </g>
          ))}
    </g>
  )
})
