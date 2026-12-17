import { unzlibSync } from 'fflate'
import { maps, worker as workerData } from 'virtual:pdf-resources'
import { type Material } from './material'
import { fromBase64 } from './assets'
import { assertRunning, stopped } from './ai'

class LocalPDFBytes {
  async fetch({ kind, filename }: { kind: string; filename: string }) {
    if (kind === 'cMapUrl' && Object.hasOwn(maps, filename)) return unzlibSync(fromBase64(maps[filename]))
    throw new Error('PDF 外部资源不可用。')
  }
}
function readable(items: Array<{ str: string; hasEOL?: boolean } | { type: string }>, limit: number) {
  let body = ''
  for (const item of items) {
    if (!('str' in item)) continue
    body += item.str
    if (item.hasEOL) body += '\n'
    if (body.length > limit) break
  }
  return body
}
const limit = 120000
export async function browserPDF(data: Uint8Array, signal: AbortSignal): Promise<Material> {
  assertRunning(signal)
  if (!globalThis.Worker) throw new Error('请使用支持 Web Worker 的浏览器或 Mac 版读取 PDF。')
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const url = URL.createObjectURL(
    new Blob([unzlibSync(fromBase64(workerData)).buffer as ArrayBuffer], { type: 'text/javascript' }),
  )
  let worker: Worker | undefined
  let api: import('pdfjs-dist').PDFWorker | undefined
  let loading: import('pdfjs-dist').PDFDocumentLoadingTask | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  let stop: () => void = () => {}
  try {
    assertRunning(signal)
    worker = new Worker(url)
    api = pdf.PDFWorker.create({ port: worker, verbosity: 0 })
    const cancel = new Promise<never>((_, reject) => {
      stop = () => reject(stopped())
      worker!.onerror = () => reject(new Error('浏览器无法启动 PDF 解析器，请改用 Mac 版。'))
      timeout = setTimeout(() => reject(new Error('PDF 提取超时，请拆成更小的文件。')), 90000)
    })
    signal.addEventListener('abort', stop, { once: true })
    loading = pdf.getDocument({
      data: data.slice(),
      worker: api,
      disableFontFace: true,
      disableAutoFetch: true,
      disableStream: true,
      disableRange: true,
      disableWorkerRendering: true,
      useWorkerFetch: false,
      useWasm: false,
      enableXfa: false,
      isOffscreenCanvasSupported: false,
      useSystemFonts: false,
      verbosity: 0,
      BinaryDataFactory: LocalPDFBytes,
    })
    const doc = await Promise.race([loading.promise, cancel])
    const rights = await Promise.race([doc.getPermissions(), cancel])
    if (rights && !rights.has(pdf.PermissionFlag.COPY)) throw new Error('PDF 限制复制，请选择允许提取文字的文件。')
    const empty: number[] = []
    let partial = doc.numPages > 120
    let text = ''
    for (let n = 1; n <= Math.min(doc.numPages, 120); n++) {
      assertRunning(signal)
      const page = await Promise.race([doc.getPage(n), cancel])
      try {
        const stream = page.streamTextContent().getReader()
        let body = ''
        while (true) {
          const { value, done } = await Promise.race([stream.read(), cancel])
          if (done) break
          body += readable(value.items, limit - text.length - body.length)
          if (body.length + text.length > limit) {
            void stream.cancel(new pdf.AbortException('PDF text limit')).catch(() => {})
            partial = true
            break
          }
        }
        body = body.trim()
        if (body) text += (text ? '\n\n' : '') + body
        else empty.push(n)
        if (text.length >= limit) {
          partial ||= n < doc.numPages || text.length > limit
          break
        }
      } finally {
        page.cleanup()
      }
    }
    if (!text) throw new Error('PDF 没有可提取的文字层。扫描页请用 Mac 版「识字 / PDF」。')
    const warning = empty.length
      ? '第 ' +
        empty.slice(0, 6).join('、') +
        (empty.length > 6 ? ' 等 ' + empty.length + ' 页' : ' 页') +
        '没有可提取的文字，扫描件可在 Mac 版识字。'
      : undefined
    return { text: text.slice(0, limit).replace(/[\ud800-\udbff]$/, ''), partial, warning }
  } catch (error) {
    assertRunning(signal)
    if (error instanceof Error) {
      if (error.name === 'PasswordException') throw new Error('PDF 已加密，请选择可直接读取的文件。')
      if (/[\u4e00-\u9fff]/.test(error.message)) throw error
    }
    throw new Error('无法提取 PDF 文字，请确认文件完整，或使用 Mac 版。')
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', stop)
    void loading?.destroy().catch(() => {})
    api?.destroy()
    worker?.terminate()
    URL.revokeObjectURL(url)
  }
}
