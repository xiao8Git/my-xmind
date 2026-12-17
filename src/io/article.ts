import { id } from '../core/model'
import { desktopApp, native } from './bridge'
import { fromBase64 } from './assets'
import { assertRunning } from './ai'
import { combineMaterials, type Material } from './material'

const limit = 4 * 1024 * 1024
export function articleAddress(raw: string) {
  try {
    const url = new URL(raw.trim())
    if (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      url.href.length <= 4096 &&
      /^[\w.-]+\.[a-z][-a-z0-9]*[a-z]$/i.test(url.hostname) &&
      !/\.(?:local|localhost|internal|arpa)$/i.test(url.hostname)
    ) {
      url.hash = ''
      return url.href
    }
  } catch {
    /* normalized error below */
  }
  throw new Error('请输入不含账号信息的公开 HTTPS 网页地址。')
}
export function articleText(html: string) {
  const template = document.createElement('template')
  template.innerHTML = html
  const doc = template.content
  const title = doc.querySelector('title')?.textContent?.trim()
  doc
    .querySelectorAll(
      'head, title, script, template, noscript, style, form, button, nav, aside, iframe, object, svg, video, audio, canvas, [hidden], [aria-hidden="true"], [role=banner], [role=navigation], footer',
    )
    .forEach((el) => el.remove())
  const content = doc.querySelector('article') ?? doc.querySelector('main, [role="main"]') ?? doc
  const blocks = content.querySelectorAll(
    'h1,h2,h3,h4,h5,h6,p,div,li,section,ul,ol,br,td,tr,th,blockquote,pre,figcaption,dt,dd',
  )
  for (const el of blocks) {
    if (/^H[1-6]$/.test(el.tagName)) el.prepend('#'.repeat(Number(el.tagName[1])) + ' ')
    if (el.tagName === 'LI') el.prepend('- ')
    el.before('\n')
    el.after(el.matches('td,th') ? '\t' : '\n')
  }
  const text = (content.textContent ?? '')
    .split(/\r?\n+/)
    .map((s) => s.replace(/[ \t\u00A0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
  if (!text.trim() || text.length < 10) throw new Error('没有提取到正文，请直接粘贴网页内容。')
  return (title && !text.startsWith('# ') ? '# ' + title + '\n' : '') + text
}
async function webBytes(url: string, signal: AbortSignal) {
  let res: Response
  try {
    res = await fetch(url, {
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal,
    })
  } catch {
    throw new Error('浏览器无法跨域读取此页面，请改用桌面版或直接粘贴正文。')
  }
  if (!res.ok) throw new Error('网页返回 HTTP ' + res.status + '，请粘贴可读取的正文。')
  const type = res.headers.get('content-type') ?? ''
  const pdf = type.split(';')[0].trim().toLowerCase() === 'application/pdf'
  const cap = pdf ? limit * 6 : limit
  const tooBig = pdf ? '在线 PDF 超过 24 MB，请从本机文件导入。' : '网页超过 4 MB。'
  if (Number(res.headers.get('content-length')) > cap) throw new Error(tooBig)
  const reader = res.body?.getReader()
  if (!reader) throw new Error('网页内容为空。')
  const parts: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > cap) throw new Error(tooBig)
      parts.push(value)
    }
  } finally {
    void reader.cancel().catch(() => {})
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.length
  }
  return { bytes, type }
}
export async function readArticle(address: string, outer: AbortSignal) {
  const url = articleAddress(address)
  assertRunning(outer)
  const ac = new AbortController()
  const requestId = id()
  const abort = () => {
    ac.abort()
    if (desktopApp) void native('cancelModel', { requestId }).catch(() => {})
  }
  const timeout = setTimeout(abort, desktopApp ? 240000 : 26000)
  outer.addEventListener('abort', abort, { once: true })
  try {
    let bytes: Uint8Array, type: string
    if (desktopApp) {
      const v = await native<{ type: string; data: string } | { pdf: Material }>('webText', { url, requestId })
      assertRunning(ac.signal)
      if ('pdf' in v) return { ...v.pdf, kind: 'pdf' as const }
      bytes = fromBase64(v.data)
      type = v.type
    } else {
      const v = await webBytes(url, ac.signal)
      bytes = v.bytes
      type = v.type
    }
    assertRunning(ac.signal)
    clearTimeout(timeout)
    const kind = type.split(';')[0].trim().toLowerCase()
    if (kind === 'application/pdf') {
      if (!new TextDecoder().decode(bytes.subarray(0, 5)).startsWith('%PDF-'))
        throw new Error('网页返回的文件不是有效 PDF。')
      const { browserPDF } = await import('./pdf-text')
      return { ...(await browserPDF(bytes, outer)), kind: 'pdf' as const }
    }
    if (!['text/html', 'text/plain', 'text/markdown', 'application/xhtml+xml'].includes(kind))
      throw new Error('只支持公开的文字网页和 PDF。')
    const sample = new TextDecoder().decode(bytes.subarray(0, 4096))
    const charset = (type.match(/charset\s*=\s*["']?([a-z\d_-]+)/i) ??
      sample.match(/<meta[^>]*charset\s*=\s*["']?([a-z\d_-]+)/i))?.[1]
    let text: string
    try {
      text = new TextDecoder(charset || 'utf-8').decode(bytes)
    } catch {
      text = new TextDecoder().decode(bytes)
    }
    if (kind.includes('html')) text = articleText(text)
    return combineMaterials([{ text, partial: false }])
  } catch (err) {
    assertRunning(outer)
    if (ac.signal.aborted) throw new Error('读取网页超时，请粘贴正文。')
    throw typeof err === 'string' ? new Error(err) : err
  } finally {
    outer.removeEventListener('abort', abort)
    clearTimeout(timeout)
  }
}
