import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
  type ButtonHTMLAttributes,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, ChevronRight, X, type LucideIcon } from 'lucide-react'
import { editor } from '../core/editor'
import { clamp, structures, type Structure } from '../core/model'
import { getTheme } from '../core/design'

export const isMac = /Mac|iPad|iPhone/.test(navigator.platform)
export const mod = isMac ? '⌘' : 'Ctrl+'
export function Logo({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-label="枝图">
      <defs>
        <linearGradient id="logo-grad" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#6588FF" />
          <stop offset="1" stopColor="#3C50E8" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="12" fill="url(#logo-grad)" />
      <path
        d="M10 20h2c8 0 5-10 14-10M12 20c8 0 5 10 14 10M14 20h16"
        stroke="white"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <circle cx="10" cy="20" r="3.7" fill="white" />
      <circle cx="27" cy="10" r="3.25" fill="white" />
      <circle cx="30" cy="20" r="3" fill="#ABF3FF" />
      <circle cx="27" cy="30" r="3.25" fill="white" />
    </svg>
  )
}
type Btn = ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: LucideIcon
  tip?: string
  active?: boolean
  size?: number
}
export function Button({ icon: Icon, tip, active, size = 18, className = '', children, ...props }: Btn) {
  return (
    <button
      type="button"
      aria-label={props['aria-label'] ?? tip}
      title={tip}
      aria-pressed={active}
      className={'btn ' + className + (active ? ' active' : '') + (!children ? ' icon-only' : '')}
      {...props}
    >
      {Icon && <Icon size={size} strokeWidth={1.85} />}
      {children}
    </button>
  )
}
export const Rule = () => <div className="rule" role="separator" />
export const Split = () => <span className="split" aria-hidden="true" />
export function Toggle({
  label,
  checked,
  change,
  disabled,
}: {
  label: string
  checked: boolean
  change: (v: boolean) => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className="row switch-row"
      onClick={() => change(!checked)}
    >
      <span>{label}</span>
      <span className={'switch' + (checked ? ' on' : '')}>
        <i />
      </span>
    </button>
  )
}
export function Row({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="row">
      <span>{title}</span>
      {children}
    </div>
  )
}
export function Section({
  title,
  option,
  children,
  className = '',
}: {
  title?: string
  option?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={'section ' + className}>
      {title && (
        <h3>
          {title}
          {option}
        </h3>
      )}
      {children}
    </section>
  )
}
export function Item({
  icon: Icon,
  label,
  keys,
  danger,
  disabled,
  active,
  onClick,
}: {
  icon?: LucideIcon
  label: string
  keys?: string
  danger?: boolean
  disabled?: boolean
  active?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={'item' + (danger ? ' danger' : '') + (active ? ' active' : '')}
      disabled={disabled}
      onClick={onClick}
    >
      {Icon && <Icon size={16} strokeWidth={1.85} />}
      <span>{label}</span>
      {keys && <kbd>{keys}</kbd>}
      {active && <Check size={15} />}
    </button>
  )
}
function positionOf(
  el: HTMLElement,
  anchor: DOMRect | { left: number; right: number; top: number; bottom: number },
  align: 'start' | 'end' | 'center',
) {
  const b = el.getBoundingClientRect()
  const x =
    align === 'start'
      ? anchor.left
      : align === 'end'
        ? anchor.right - b.width
        : (anchor.left + anchor.right - b.width) / 2
  const y =
    anchor.bottom + 7 + b.height > innerHeight - 10 && anchor.top > b.height
      ? anchor.top - b.height - 7
      : anchor.bottom + 7
  el.style.left = clamp(x, 8, Math.max(8, innerWidth - b.width - 8)) + 'px'
  el.style.top = clamp(y, 8, Math.max(8, innerHeight - b.height - 8)) + 'px'
}
export function Floating({
  anchor,
  at,
  align = 'start',
  close,
  children,
  className = '',
  autoClose = true,
}: {
  anchor?: RefObject<HTMLElement | null>
  at?: { x: number; y: number }
  align?: 'start' | 'end' | 'center'
  close: () => void
  children: ReactNode
  className?: string
  autoClose?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const trigger = anchor?.current
    const pos = trigger?.getBoundingClientRect() ?? { left: at!.x, right: at!.x, top: at!.y, bottom: at!.y }
    positionOf(ref.current!, pos, align)
    const outside = (e: PointerEvent) => {
      const t = e.target as Node
      if (!ref.current?.contains(t) && !trigger?.contains(t)) close()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close()
      }
      if (!['ArrowDown', 'ArrowUp'].includes(e.key) || (e.target as HTMLElement).matches('input,textarea')) return
      const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
      if (!buttons.length) return
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
      e.preventDefault()
      e.stopPropagation()
      buttons[(index + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus()
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('resize', close)
    }
  })
  return createPortal(
    <div
      ref={ref}
      className={'popup ' + className}
      role="menu"
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation()
        if (autoClose && (e.target as HTMLElement).closest('button')) close()
      }}
    >
      {children}
    </div>,
    document.body,
  )
}
export function Menu({
  trigger,
  children,
  align,
  className = '',
  autoClose = true,
}: {
  trigger: ReactNode
  children: ReactNode
  align?: 'start' | 'center' | 'end'
  className?: string
  autoClose?: boolean
}) {
  const anchor = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <>
      <span className={'menu-trigger' + (open ? ' opened' : '')} ref={anchor} onClick={() => setOpen(!open)}>
        {trigger}
      </span>
      {open && (
        <Floating
          anchor={anchor}
          align={align}
          className={className}
          autoClose={autoClose}
          close={() => setOpen(false)}
        >
          {children}
        </Floating>
      )}
    </>
  )
}
export function Dialog({
  title,
  children,
  width = 460,
  close = () => editor.show(null),
  className = '',
}: {
  title: string
  children: ReactNode
  width?: number
  close?: () => void
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const latestClose = useRef(close)
  latestClose.current = close
  useEffect(() => {
    const active = document.activeElement as HTMLElement
    if (!ref.current?.contains(active)) ref.current?.focus()
    const trap = (e: KeyboardEvent) => {
      if (Array.from(document.querySelectorAll('.veil > .dialog')).at(-1) !== ref.current) return
      if (e.key === 'Escape' && !e.isComposing && !document.querySelector('.popup')) {
        e.preventDefault()
        e.stopPropagation()
        latestClose.current()
      }
      if (e.key !== 'Tab' || !ref.current) return
      const items = [
        ...ref.current.querySelectorAll<HTMLElement>('button:not(:disabled),input,textarea,select,[tabindex="0"]'),
      ]
      if (e.shiftKey && document.activeElement === items[0]) {
        e.preventDefault()
        items.at(-1)?.focus()
      }
      if (!e.shiftKey && document.activeElement === items.at(-1)) {
        e.preventDefault()
        items[0]?.focus()
      }
    }
    window.addEventListener('keydown', trap, true)
    return () => {
      window.removeEventListener('keydown', trap, true)
      if (active?.isConnected && !active.matches('input,textarea')) active.focus?.({ preventScroll: true })
    }
  }, [])
  return createPortal(
    <div
      className="veil"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div
        className={'dialog ' + className}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={ref}
        style={{ width }}
      >
        <header>
          <h2>{title}</h2>
          <Button icon={X} tip="关闭" onClick={close} />
        </header>
        {children}
      </div>
    </div>,
    document.body,
  )
}
export function DialogButtons({
  ok = '确定',
  cancel = '取消',
  danger,
  onClick,
  disabled,
  close = () => editor.show(null),
}: {
  ok?: string
  cancel?: string
  danger?: boolean
  onClick?: () => void
  disabled?: boolean
  close?: () => void
}) {
  return (
    <footer className="dialog-actions">
      <Button className="outline" onClick={close}>
        {cancel}
      </Button>
      <Button
        className={danger ? 'red' : 'primary'}
        onClick={onClick}
        type={onClick ? 'button' : 'submit'}
        disabled={disabled}
      >
        {ok}
      </Button>
    </footer>
  )
}
export function StructureIcon({ kind, size = 26 }: { kind: Structure; size?: number }) {
  const paths: Record<Structure, string> = {
    treeLeft: 'M21 7V23H12M21 13H12M21 18H12',
    braceLeft: 'M18 14H16Q13 14 13 10V7Q13 5 11 5M16 14Q13 14 13 18V21Q13 23 11 23M3 6H7M3 14H7M3 22H7',
    fishRight: 'M22 14H2M16 14L11 6H8M10 14L5 22H2',
    matrixColumn: 'M3 6H25V23H3ZM3 12H25M3 18H25M10 6V23',
    mind: 'M9 14H7Q5 14 5 10V7H2M7 14Q5 14 5 18V21H2M19 14H21Q23 14 23 10V7H26M21 14Q23 14 23 18V21H26',
    right: 'M8 14H12Q15 14 15 11V7H23M12 14H23M12 14Q15 14 15 17V21H23',
    left: 'M20 14H16Q13 14 13 11V7H5M16 14H5M16 14Q13 14 13 17V21H5',
    down: 'M14 8V15M4 20V14H24V20M14 14V20M2 21H6M12 21H16M22 21H26',
    up: 'M14 20V13M4 8V14H24V8M14 14V8M2 7H6M12 7H16M22 7H26',
    tree: 'M7 7V23H16M7 13H16M7 18H16',
    brace: 'M10 14H12Q15 14 15 10V7Q15 5 17 5M12 14Q15 14 15 18V21Q15 23 17 23M21 6H25M21 14H25M21 22H25',
    timeline: 'M3 14H25M10 14V6H14M19 14V22H23',
    vertical: 'M14 6V26M14 13H22M14 20H6',
    fish: 'M6 14H26M12 14L17 6H20M18 14L23 22H26',
    table: 'M6 5H24V23H6ZM6 11H24M6 17H24M14 5V23',
    matrix: 'M3 6H25V23H3ZM3 12H25M10 6V23M18 6V23',
    grid: 'M3 5H12V12H3ZM17 5H26V12H17ZM3 16H12V23H3ZM17 16H26V23H17Z',
  }
  const pos: Record<string, number[]> = {
    right: [1, 11],
    left: [18, 11],
    down: [9, 3],
    up: [9, 19],
    tree: [2, 3],
    treeLeft: [17, 3],
    braceLeft: [18, 11],
    fishRight: [18, 11],
    brace: [1, 11],
    vertical: [9, 2],
    fish: [1, 11],
    timeline: [1, 11],
  }
  const [x, y] = pos[kind] ?? [9, 11]
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[kind]} />
      {!['grid', 'matrix', 'matrixColumn', 'table'].includes(kind) && (
        <rect x={x} y={y} width="9" height="6" rx="1.8" fill="currentColor" stroke="none" />
      )}
    </svg>
  )
}
export function StructureMenu({ value, change }: { value: Structure; change: (v: Structure) => void }) {
  return (
    <Menu
      align="end"
      className="structures"
      trigger={
        <button className="structure-picker" title="切换结构">
          <StructureIcon kind={value} />
          <span>{structures[value][0]}</span>
          <ChevronDown size={15} />
        </button>
      }
    >
      {(Object.keys(structures) as Structure[]).map((k) => (
        <button key={k} className={k === value ? 'active' : ''} onClick={() => change(k)}>
          <StructureIcon kind={k} />
          {structures[k][0]}
        </button>
      ))}
    </Menu>
  )
}
export function ThemePreview({ theme }: { theme: string }) {
  const t = getTheme(theme)
  return (
    <svg viewBox="0 0 110 55" width="100%" height="100%" aria-hidden="true">
      {[0, 1, 2, 3].map((k) => {
        const c = t.colors[[0, 1, 3, 4][k]]
        return (
          <g
            key={k}
            transform={'translate(55 27.5) scale(' + (k < 2 ? 1 : -1) + ' ' + (k % 2 === 0 ? -1 : 1) + ')'}
          >
            <path
              d="M7 0C18 0 14 13 25 13M32 13C39 13 36 8 42 8H47M32 13C39 13 36 18 42 18H47"
              stroke={c}
              strokeWidth="1.6"
              fill="none"
              strokeLinecap="round"
            />
            {t.mode === 'minimal' ? (
              <path d="M21 10H33" stroke={c} strokeWidth="2.5" />
            ) : (
              <rect
                x="21"
                y="9.5"
                rx="2"
                width="13"
                height="7"
                fill={t.mode === 'outline' ? t.background : c}
                stroke={c}
              />
            )}
          </g>
        )
      })}
      <rect x="44" y="22" width="22" height="11" rx="3" fill={t.root} />
    </svg>
  )
}
export function ColorPicker({
  value,
  change,
  colors,
  label = '颜色',
}: {
  value: string
  change: (hex: string) => void
  colors: string[]
  label?: string
}) {
  return (
    <div className="swatches" role="group" aria-label={label}>
      {colors.map((c) => (
        <button
          className={'swatch' + (value.toLowerCase() === c.toLowerCase() ? ' active' : '')}
          key={c}
          style={{ '--swatch': c } as CSSProperties}
          title={c}
          onClick={() => change(c)}
        />
      ))}
      <label className="swatch custom" title="自定义颜色">
        <input
          type="color"
          aria-label={label}
          value={/^#[a-f0-9]{6}$/i.test(value) ? value : '#ffffff'}
          onChange={(e) => change(e.target.value)}
        />
      </label>
    </div>
  )
}
export function Expand({ title, children, open = false }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details open={open || undefined}>
      <summary>
        <ChevronRight size={15} />
        {title}
      </summary>
      {children}
    </details>
  )
}
