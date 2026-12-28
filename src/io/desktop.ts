import { editor as e } from '../core/editor'
import { desktopApp, native, type NativeFile } from './bridge'
import { flush, flushForUpdate } from './library'
import { inCollaboration } from '../live/room'
import { version } from '../../package.json'
import { openNative, openDialog, save } from './files'

function editing() {
  const focus = document.activeElement
  return focus instanceof HTMLElement && (focus.isContentEditable || focus.matches('input,textarea,select'))
}
export async function installDesktop() {
  if (!desktopApp) return
  window.zhituNative = async (name, payload) => {
    if (name === 'flushUpdate') {
      if (e.get().modal !== 'updates' || inCollaboration()) return false
      if (editing()) (document.activeElement as HTMLElement).blur()
      return (await flushForUpdate()) && e.get().modal === 'updates' && !inCollaboration()
    }
    if (name === 'flush') {
      if (editing()) (document.activeElement as HTMLElement).blur()
      await flush()
      return e.get().saved !== 'error'
    }
    if (name === 'file' && payload) {
      if (e.get().modal || e.get().presenting) return false
      try {
        await openNative(payload)
        return true
      } catch (error) {
        e.error(error)
        return false
      }
    }
    if (name === 'undo' || name === 'redo') {
      if (editing()) document.execCommand(name)
      else if (!e.get().modal) e.history(name === 'redo')
      return true
    }
    if (e.get().modal || e.get().presenting) return false
    switch (name) {
      case 'new':
        e.show('new')
        break
      case 'open':
        openDialog()
        break
      case 'save':
        return !!(await save())
      case 'copyAs':
        return !!(await save(true))
      case 'compare':
        if (e.get().doc.original) e.show('compare')
        else e.notify('打开 .xmind 文件后可对照原稿')
        break
      case 'library':
        e.show('library')
        break
      case 'print':
        if (e.get().editing) (document.activeElement as HTMLElement | null)?.blur()
        e.show('print')
        break
      case 'compatibility':
        e.show('compatibility')
        break
      case 'export':
        e.show('export')
        break
      case 'updates':
        if (editing()) (document.activeElement as HTMLElement).blur()
        e.show('updates')
        break
      case 'help':
        e.show('help')
        break
      case 'manual':
        e.show('manual')
        break
      case 'keys':
        e.show('shortcuts')
        break
      case 'search':
        e.patch({ search: true })
        document.querySelector<HTMLInputElement>('.search-input')?.select()
        break
      case 'fit':
        e.reveal()
        break
      case 'enlarge':
        e.reveal('step', 1.15)
        break
      case 'reduce':
        e.reveal('step', 1 / 1.15)
        break
      case 'zen':
        e.patch({ zen: !e.get().zen, reveal: { kind: 'fit' } })
        break
      case 'pitch':
        e.patch({ presenting: true })
        break
      case 'studio':
        if (e.get().editing) (document.activeElement as HTMLElement | null)?.blur()
        e.ai()
        break
      case 'aiMap':
        e.ai('map')
        break
      case 'ai':
        e.show('aiSetup')
        break
      case 'room':
        e.show('collab')
        break
      case 'all':
        if (editing()) document.execCommand('selectAll')
        else e.select([...e.index.keys()].filter((k) => k !== e.sheet.rootTopic.id))
        break
      default:
        return false
    }
    return true
  }
  window.zhituWindows?.connect(
    window.zhituNative,
    (key, piece) => window.zhituModelChunk?.(key, piece),
    (key, event) => window.zhituUpdateProgress?.(key, event),
  )
  try {
    const start = await native<NativeFile | null>('ready')
    if (start) await openNative(start)
  } catch (error) {
    e.error(error)
  } finally {
    const notice = await native<string | null>('opened').catch(e.error)
    if (notice === 'updated') e.notify('已更新至枝图 ' + version)
    if (notice === 'failed') e.notify('更新未完成，请重新检查或从发布页手动安装。', true)
  }
}
