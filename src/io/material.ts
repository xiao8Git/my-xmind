import { contextText } from '../core/assistant'
import { type Topic, id } from '../core/model'
import { visit } from '../core/tree'
import { decode, FILE_LIMIT } from './archive'
import { native, macApp, desktopApp, windowsApp } from './bridge'
import { windowsRecording, windowsMovie } from './windowsMedia'
import { toBase64 } from './assets'
import { assertRunning } from './ai'
import { readDocument } from './text'
import { INPUT_LIMIT } from './agent'

export type Material = { text: string; partial: boolean; warning?: string }
export const acceptedMaterials =
  '.txt,.md,.markdown,.csv,.tsv,.docx,.xlsx,.pptx,.xmind,.mm,.opml,.xml,.json,.srt,.vtt' +
  ',.pdf' +
  (desktopApp ? ',image/*' : '')
export function combineMaterials(parts: Material[]): Material {
  const text = parts
    .map((p) => p.text.trim())
    .filter(Boolean)
    .join('\n\n')
  if (!text) throw new Error('没有找到可用的文字。')
  const warning = [...new Set(parts.map((p) => p.warning).filter(Boolean))].join(' ')
  return {
    ...(warning ? { warning } : {}),
    text: text.slice(0, INPUT_LIMIT).replace(/[\ud800-\udbff]$/, ''),
    partial: text.length > INPUT_LIMIT || parts.some((p) => p.partial),
  }
}
export async function recognize(data: Uint8Array | undefined, signal: AbortSignal) {
  if (!desktopApp) throw new Error('请在桌面版中提取图片或 PDF 文字。')
  if (data && data.byteLength > 48 * 1024 * 1024)
    throw new Error('图片过大。请用“图片 / PDF”按钮选择 128 MB 以内的原文件。')
  assertRunning(signal)
  const requestId = id()
  const abort = () => void native('cancelModel', { requestId }).catch(() => {})
  signal.addEventListener('abort', abort, { once: true })
  try {
    const result = await native<Material | null>('extractText', {
      requestId,
      ...(data ? { image: toBase64(data) } : {}),
    })
    assertRunning(signal)
    return result
  } catch (err) {
    throw typeof err === 'string' ? new Error(err) : err
  } finally {
    signal.removeEventListener('abort', abort)
  }
}
function toText(root: Topic) {
  let count = 0
  visit(root, ({ node }) => {
    count += node.title.length
  })
  if (count > 8_000_000) throw new Error('文件内容过长，请选择更小的导图。')
  return contextText(root)
}
export async function readMaterial(file: File, signal: AbortSignal): Promise<Material> {
  if (!file.size || file.size > FILE_LIMIT) throw new Error('请选择不超过 128 MB 的非空文件。')
  assertRunning(signal)
  const data = new Uint8Array(await file.arrayBuffer())
  assertRunning(signal)
  if (!macApp && (/\.pdf$/i.test(file.name) || file.type === 'application/pdf')) {
    const { browserPDF } = await import('./pdf-text')
    return browserPDF(data, signal)
  }
  if (file.type.startsWith('image/') || /\.(pdf|jpe?g|png|webp|tiff?|bmp|gif|heic)$/i.test(file.name)) {
    const result = await recognize(data, signal)
    if (!result) throw new Error('已取消提取。')
    return result
  }
  let text: string
  if (/\.(txt|md|markdown|srt|vtt|csv|tsv)$/i.test(file.name)) {
    text = decode(data)
    if (/\.(srt|vtt)$/i.test(file.name))
      text = text.replace(/^(?:WEBVTT.*|\d+\s*|\d\d:[\d:.,]+.*?-->.*)$/gm, '').replace(/\n\s*\n/g, '\n')
  } else if (/\.(docx|xlsx|pptx|xmind|opml|mm|xml|json)$/i.test(file.name)) {
    // Importers may synthesize a root title from a local filename when the
    // format has no document title. Keep that metadata out of references.
    const document = readDocument(data, '材料.' + file.name.split('.').at(-1))
    text = document.sheets.map((sheet) => '# ' + sheet.title + '\n' + toText(sheet.rootTopic)).join('\n\n')
  } else throw new Error('此文件类型暂不支持。请使用文本、Office 文档或导图。')
  return combineMaterials([{ text, partial: false }])
}
export async function transcribe(
  file: File,
  language: string,
  signal: AbortSignal,
  timed = false,
): Promise<Material> {
  if (!desktopApp) throw new Error('本机录音转写需要桌面版。')
  if (!file.size || file.size > 48 * 1024 * 1024) throw new Error('请选择 48 MB 内的非空录音。')
  if (windowsApp) return windowsRecording(file, language, timed, signal)
  const type = file.name.split('.').at(-1)?.toLowerCase()
  assertRunning(signal)
  const data = new Uint8Array(await file.arrayBuffer())
  assertRunning(signal)
  const requestId = id()
  const abort = () => void native('cancelModel', { requestId }).catch(() => {})
  signal.addEventListener('abort', abort, { once: true })
  try {
    const material = await native<Material>('transcribe', {
      requestId,
      type,
      language,
      timed,
      audio: toBase64(data),
    })
    assertRunning(signal)
    return material
  } catch (err) {
    throw typeof err === 'string' ? new Error(err) : err
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

export type MovieOptions = { language: string; voice: boolean; interval: number }
export async function movieText(options: MovieOptions, signal: AbortSignal) {
  if (windowsApp) return windowsMovie(options, signal)
  if (!macApp) throw new Error('读取本地视频需要桌面版。')
  assertRunning(signal)
  const requestId = id()
  const abort = () => void native('cancelModel', { requestId }).catch(() => {})
  signal.addEventListener('abort', abort, { once: true })
  try {
    const value = await native<Material | null>('movieText', { ...options, requestId })
    assertRunning(signal)
    return value
  } catch (err) {
    throw typeof err === 'string' ? new Error(err) : err
  } finally {
    signal.removeEventListener('abort', abort)
  }
}
// Only explicit timestamped lines are exported, so an unrelated web
// excerpt or a frame's OCR text never becomes a subtitle by accident.
const timing = /^\[(\d{2}:[0-5]\d\.\d{2})\s*→\s*(\d{2}:[0-5]\d\.\d{2})\]\s+(.+)$/u
export const hasSubtitles = (text: string) => /^\[\d{2}:\d{2}\.\d{2}\s*→/mu.test(text)
export function subtitleFile(text: string) {
  const stamp = (s: string) => '00:' + s.replace('.', ',') + '0'
  const cues: string[] = []
  let prior = ''
  for (const line of text.split(/\r?\n/)) {
    if (!hasSubtitles(line)) continue
    const match = line.match(timing)
    if (
      !match ||
      match[1].slice(0, 2) >= '60' ||
      match[2].slice(0, 2) >= '60' ||
      match[1] >= match[2] ||
      match[1] < prior ||
      !match[3].trim()
    )
      throw new Error('请检查字幕的时间、顺序和内容。每次导出一段录音或视频。')
    prior = match[1]
    cues.push(
      cues.length +
        1 +
        '\r\n' +
        stamp(match[1]) +
        ' --> ' +
        stamp(match[2]) +
        '\r\n' +
        match[3].trim().replaceAll('<', '＜').replaceAll('>', '＞'),
    )
  }
  if (!cues.length) throw new Error('未找到带时间的字幕段落。')
  return cues.join('\r\n\r\n') + '\r\n'
}
