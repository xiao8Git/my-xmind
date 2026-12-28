import { editor as e } from '../core/editor'
import { toBase64 } from './assets'

export interface NativeFile {
  name: string
  data: string
  token?: string
}
export type UpdateProgress = { stage: 'download'; percent?: number } | { stage: 'verify' }
export interface Host {
  postMessage: (request: Record<string, unknown>) => Promise<unknown>
}
declare global {
  interface Window {
    zhituWindows?: Host & {
      connect: (
        command: (action: string, payload?: NativeFile) => Promise<boolean>,
        modelChunk: (request: string, piece: string) => void,
        updateProgress: (request: string, event: UpdateProgress) => void,
      ) => void
    }
    webkit?: { messageHandlers?: { zhitu?: Host } }
    zhituUpdateProgress?: (request: string, event: UpdateProgress) => void
    zhituNative?: (action: string, payload?: NativeFile) => Promise<boolean>
  }
}
export const macApp = Boolean(window.webkit?.messageHandlers?.zhitu)
export const windowsApp = Boolean(window.zhituWindows)
export const desktopApp = macApp || windowsApp
const bridge = window.zhituWindows ?? window.webkit?.messageHandlers?.zhitu
export async function native<T>(action: string, options: Record<string, unknown> = {}): Promise<T> {
  if (!bridge) throw new Error('请在枝图桌面版中使用此操作。')
  return (await bridge.postMessage({ action, ...options })) as T
}
export const safeFileName = (name: string) =>
  name
    .replace(/[\\/:*?"<>|\x00-\x1F]/g, '-')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 160) || '未命名导图'
export function safeLink(url: string) {
  try {
    const parsed = new URL(url)
    return ['http:', 'https:', 'mailto:'].includes(parsed.protocol) ? parsed.href : undefined
  } catch {
    return undefined
  }
}
export function openLink(url: string) {
  const checked = safeLink(url)
  if (!checked) {
    e.notify('仅允许打开网页、邮件和文档内主题链接。', true)
    return
  }
  if (desktopApp) void native('link', { url: checked }).catch(e.error)
  else window.open(checked, '_blank', 'noopener,noreferrer')
}
export async function download(
  name: string,
  bytes: Uint8Array,
  mime = 'application/octet-stream',
  token?: string,
) {
  const fileName = safeFileName(name)
  if (desktopApp)
    return await native<{ token?: string; name: string } | null>('save', {
      name: fileName,
      data: toBase64(bytes),
      ...(token ? { token } : {}),
    })
  const blob = new Blob([new Uint8Array(bytes)], { type: mime })
  const href = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = href
  link.download = fileName
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(href), 45000)
  return { name: fileName, token: undefined }
}
export function chooseFile(accept: string, callback: (f: File) => Promise<void> | void) {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = accept
  input.addEventListener(
    'change',
    () => {
      const file = input.files?.[0]
      if (file) Promise.resolve(callback(file)).catch(e.error)
    },
    { once: true },
  )
  input.click()
}
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const el = document.createElement('textarea')
    el.value = text
    el.style.position = 'fixed'
    el.style.opacity = '0'
    document.body.append(el)
    el.select()
    const ok = document.execCommand('copy')
    el.remove()
    if (!ok) throw new Error('未能访问剪贴板，请选择文本手动复制。')
  }
}
