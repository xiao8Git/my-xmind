import { editor as e, type View } from '../core/editor'
import { children, indexTree } from '../core/tree'
import { type Topic } from '../core/model'
import { addAsset, openDialog, save } from '../io/files'
import { plainText, fromLines } from '../io/text'
import { mod } from './common'
import { layout } from '../view/layout'
import { cx, cy } from '../view/measure'

export const shortcuts = [
  {
    title: '思维导图',
    items: [
      ['同级主题', 'Enter'],
      ['子主题', 'Tab'],
      ['上方同级主题', 'Shift + Enter'],
      ['父主题', mod + 'Enter'],
      ['编辑主题', 'F2 / 双击'],
      ['标题换行', 'Shift + Enter'],
      ['折叠或展开', 'Space'],
      ['移动选择', '↑ ↓ ← →'],
      ['多选主题', mod + '点选'],
      ['连续多选', 'Shift + 点选'],
      ['框选', 'Shift + 拖动空白处'],
      ['自由主题', '双击空白处'],
      ['转为自由主题', 'Alt + 拖到空白处'],
      ['删除主题', 'Delete'],
      ['仅删除当前层', 'Shift + Delete'],
    ],
  },
  {
    title: '编辑',
    items: [
      ['撤销', mod + 'Z'],
      ['重做', mod + 'Shift + Z'],
      ['剪切 / 复制 / 粘贴', mod + 'X / C / V'],
      ['创建副本', mod + 'D'],
      ['上移 / 下移', 'Alt + ↑ / ↓'],
      ['缩进 / 减少缩进', 'Alt + → / ←'],
      ['大纲中缩进', 'Tab / Shift + Tab'],
      ['粗体 / 斜体', mod + 'B / I'],
      ['添加链接', mod + 'K'],
      ['切换待办', mod + 'Shift + T'],
      ['打开备注', 'F4'],
      ['搜索与替换', mod + 'F'],
      ['复制 / 粘贴样式', mod + 'Alt + C / V'],
    ],
  },
  {
    title: '文件与视图',
    items: [
      ['新建', mod + 'N'],
      ['打开', mod + 'O'],
      ['保存 .xmind', mod + 'S'],
      ['另存为', mod + 'Shift + S'],
      ['导出', mod + 'Shift + E'],
      ['打印导图', mod + 'P'],
      ['导图 / 大纲 / 看板 / 甘特图', 'Alt + 1 / 2 / 3 / 4'],
      ['适应画布', mod + '0'],
      ['放大 / 缩小', mod + '+ / −'],
      ['平移画布', '拖动空白处'],
      ['专注模式', 'F8'],
      ['头脑风暴', mod + 'Shift + B'],
      ['AI 创作台', mod + 'Shift + I'],
      ['演示', 'F5'],
      ['退出当前模式', 'Esc'],
      ['快捷键', '?'],
    ],
  },
]
function editing(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || target.matches('input,textarea,select'))
}
function chooseNeighbor(key: string, range: boolean) {
  const s = e.get()
  const visible = indexTree(e.sheet.rootTopic, true)
  const node = e.node
  const entry = visible.get(node.id)
  let next: Topic | undefined
  if (s.view === 'outline') {
    const ids = [...visible.keys()]
    const i = ids.indexOf(node.id)
    if (key === 'ArrowDown' || key === 'ArrowUp') next = visible.get(ids[i + (key === 'ArrowUp' ? -1 : 1)])?.node
    else if (key === 'ArrowLeft') {
      if (children(node).length && node.branch !== 'folded') e.fold()
      else next = entry?.parent
    } else if (node.branch === 'folded') e.fold()
    else next = children(node)[0]
  } else {
    const scene = layout(e.sheet, s.focus ? e.index.get(s.focus)?.node : undefined)
    const current = scene.lookup.get(node.id) ?? scene.nodes[0]
    const horizontal = key === 'ArrowLeft' || key === 'ArrowRight'
    const sign = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1
    let best = Infinity
    for (const b of scene.nodes) {
      if (b === current) continue
      const x = cx(b) - cx(current),
        y = cy(b) - cy(current)
      const distance = (horizontal ? x : y) * sign,
        delta = Math.abs(horizontal ? y : x)
      if (distance < 3) continue
      const weighted = distance + delta * 1.9 + Math.max(0, delta - distance) * 2.5
      if (weighted < best) {
        best = weighted
        next = b.node
      }
    }
  }
  if (next) e.pick(next.id, { range, show: true })
}
function down(ev: KeyboardEvent) {
  const s = e.get()
  if (
    s.presenting ||
    s.modal ||
    document.querySelector('[role=dialog]') ||
    ev.defaultPrevented ||
    ev.isComposing ||
    ev.keyCode === 229
  )
    return
  const key = ev.key.toLowerCase(),
    command = ev.metaKey || ev.ctrlKey,
    shift = ev.shiftKey
  if (command && ['s', 'o', 'n'].includes(key)) {
    ev.preventDefault()
    if (key === 's') void save(shift)
    if (key === 'o') openDialog()
    if (key === 'n') e.show('new')
    return
  }
  if (command && shift && key === 'i') {
    ev.preventDefault()
    if (s.editing) (document.activeElement as HTMLElement | null)?.blur()
    e.ai()
    return
  }
  if (command && key === 'p') {
    ev.preventDefault()
    if (s.editing) (document.activeElement as HTMLElement | null)?.blur()
    e.show('print')
    return
  }
  if (command && key === 'f') {
    ev.preventDefault()
    e.patch({ search: true })
    document.querySelector<HTMLInputElement>('.search-input')?.select()
    return
  }
  if (key === 'escape') {
    ev.preventDefault()
    if (s.editing) e.endEdit()
    else if (s.search) e.patch({ search: false, query: '', filters: undefined })
    else if (s.linkFrom) e.patch({ linkFrom: undefined })
    else if (s.zen) e.patch({ zen: false, reveal: { kind: 'fit' } })
    else if (s.focus) e.patch({ focus: undefined, reveal: { kind: 'fit' } })
    else if (editing(ev.target)) (ev.target as HTMLElement).blur()
    else if (s.ids.length || s.decor) e.select([])
    else e.panel(null)
    return
  }
  if (editing(ev.target) || s.editing || s.editSheet || document.querySelector('.popup')) return
  const node = e.node,
    formats = node.style?.properties
  let handled = true
  if (command) {
    if (ev.altKey && (ev.code === 'KeyC' || ev.code === 'KeyV')) {
      ev.preventDefault()
      if (ev.code === 'KeyC') e.copyFormat()
      else e.pasteFormat()
      return
    }
    switch (key) {
      case 'z':
        e.history(shift)
        break
      case 'y':
        e.history(true)
        break
      case 'k':
        e.show('link')
        break
      case 'd':
        e.duplicate()
        break
      case 'e':
        if (shift) e.show('export')
        else handled = false
        break
      case 'a':
        e.select([...indexTree(e.sheet.rootTopic, true).keys()].filter((k) => k !== e.sheet.rootTopic.id))
        break
      case '=':
      case '+':
        e.reveal('step', 1.15)
        break
      case '-':
        e.reveal('step', 1 / 1.15)
        break
      case '0':
        e.reveal()
        break
      case 'enter':
        e.add('parent')
        break
      case 't':
        if (shift) e.toggleTask()
        else handled = false
        break
      case 'b': {
        if (shift) {
          e.show('ideas')
          break
        }
        const current = formats?.['fo:font-weight']
        const bold = current ? current === 'bold' : (e.index.get(node.id)?.depth ?? 0) < 2
        e.format({ 'fo:font-weight': bold ? 'normal' : 'bold' })
        break
      }
      case 'i':
        e.format({ 'fo:font-style': formats?.['fo:font-style'] === 'italic' ? 'normal' : 'italic' })
        break
      default:
        handled = false
    }
  } else if (ev.altKey) {
    const arrows = { arrowup: 'up', arrowdown: 'down', arrowleft: 'outdent', arrowright: 'indent' } as const
    if (Object.hasOwn(arrows, key)) e.reorder(arrows[key as keyof typeof arrows])
    else if (/^Digit[1-4]$/.test(ev.code))
      e.switchView((['map', 'outline', 'board', 'gantt'] as View[])[Number(ev.code.slice(5)) - 1])
    else handled = false
  } else if (key === 'f8') e.patch({ zen: !s.zen, reveal: { kind: 'fit' } })
  else if (key === 'f5') e.patch({ presenting: true })
  else if (key === '?') e.show('shortcuts')
  else if (key === 'f4') e.panel('info')
  else if (s.view === 'map' || s.view === 'outline') {
    switch (key) {
      case 'tab':
        if (s.view === 'map') e.add(shift ? 'sibling' : 'child')
        else e.reorder(shift ? 'outdent' : 'indent')
        break
      case 'enter':
        e.add(shift ? 'before' : 'sibling')
        break
      case 'delete':
      case 'backspace':
        e.delete(shift)
        break
      case 'f2':
        e.startEdit()
        break
      case ' ':
        if (!ev.repeat) e.fold()
        break
      case 'arrowup':
      case 'arrowdown':
      case 'arrowleft':
      case 'arrowright':
        chooseNeighbor(ev.key, shift)
        break
      default:
        if (ev.key.length === 1 && s.ids.length && !s.readonly) e.startEdit(node.id, ev.key)
        else handled = false
    }
  } else handled = false
  if (handled) ev.preventDefault()
}
let lastCopy = ''
function copyEvent(ev: ClipboardEvent) {
  const s = e.get()
  if (editing(ev.target) || !ev.clipboardData || s.modal || !s.ids.length || s.presenting) return
  ev.preventDefault()
  const block = e.copy()
  lastCopy = plainText(block.nodes)
  ev.clipboardData.setData('text/plain', lastCopy)
  ev.clipboardData.setData('application/x-zhitu-branch', '1')
  if (ev.type === 'cut') e.delete()
}
function pasteEvent(ev: ClipboardEvent) {
  const data = ev.clipboardData,
    s = e.get()
  if (!data || editing(ev.target) || s.modal || s.presenting || s.readonly) return
  const image = Array.from(data.files).find((f) => f.type.startsWith('image/'))
  if (image) {
    ev.preventDefault()
    void addAsset(image).catch(e.error)
    return
  }
  const text = data.getData('text/plain')
  if (!text.trim()) return
  ev.preventDefault()
  if (e.clipboard && lastCopy === text && data.types.includes('application/x-zhitu-branch')) e.paste()
  else
    try {
      const { list } = fromLines(text)
      e.paste({ nodes: list, links: [] })
    } catch (error) {
      e.error(error)
    }
}
export function installShortcuts() {
  window.addEventListener('keydown', down)
  window.addEventListener('copy', copyEvent)
  window.addEventListener('cut', copyEvent)
  window.addEventListener('paste', pasteEvent)
  return () => {
    window.removeEventListener('keydown', down)
    window.removeEventListener('copy', copyEvent)
    window.removeEventListener('cut', copyEvent)
    window.removeEventListener('paste', pasteEvent)
  }
}
