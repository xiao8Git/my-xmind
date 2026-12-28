'use strict'
const { lookup } = require('node:dns/promises')
const https = require('node:https')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { mb } = require('./storage.cjs')

function remoteLink(raw) {
  if (typeof raw !== 'string' || raw.length > 8192 || /[\x00-\x1f]/.test(raw)) throw Error('链接无效。')
  const url = new URL(raw)
  if (!['https:', 'http:', 'mailto:'].includes(url.protocol) || url.username || url.password)
    throw Error('不支持此链接。')
  return url.href
}

function modelRequest({ action, url: raw, body, key = '' }) {
  const url = new URL(raw)
  const listing = action === 'models',
    video = action === 'youtubeVideo',
    image = action === 'generateImage'
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  const matches = listing
    ? /\/(?:models|api\/tags)$/.test(url.pathname)
    : video
      ? raw === 'https://generativelanguage.googleapis.com/v1beta/interactions'
      : image
        ? url.pathname.endsWith('/images/generations')
        : action === 'model' && /\/(?:chat\/completions|api\/chat)$/.test(url.pathname)
  if (
    !matches ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !(url.protocol === 'https:' || (local && url.protocol === 'http:'))
  )
    throw Error('请检查模型接口地址。')
  if (
    !listing &&
    (!body || typeof body !== 'string' || Buffer.byteLength(body) > (image || video ? 64000 : 7000000))
  )
    throw Error('请缩短模型输入。')
  if (typeof key !== 'string' || key.length > 8192 || /[\x00-\x1f\x7f]/.test(key)) throw Error('密钥格式错误。')
  const headers = listing ? {} : { 'Content-Type': 'application/json' }
  if (key) {
    if (video) {
      headers['x-goog-api-key'] = key
      headers['Api-Revision'] = '2026-05-20'
    } else headers.Authorization = 'Bearer ' + key
  }
  return {
    url,
    opts: {
      method: listing ? 'GET' : 'POST',
      headers,
      body: listing ? undefined : body,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
    },
  }
}
async function model(input, signal, onChunk) {
  const { url, opts } = modelRequest(input)
  const response = await fetch(url, { ...opts, signal }).catch(() => {
    throw Error('无法连接模型服务，请检查地址或服务状态。')
  })
  const limit = input.action === 'generateImage' ? 24000000 : 2000000
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel()
    throw Error(
      response.ok ? '模型回复过大或为空。' : '服务返回 HTTP ' + response.status + '，请检查地址、模型和权限。',
    )
  }
  let size = 0,
    out = '',
    pending = '',
    last = 0
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const stream = input.action === 'model' && input.stream === true
  for await (const part of response.body) {
    size += part.byteLength
    if (size > limit) throw Error('模型回复过大。')
    const chunk = decoder.decode(part, { stream: true })
    out += chunk
    if (stream) {
      pending += chunk
      if (Date.now() - last >= 60 || pending.length >= 8192) {
        onChunk(pending)
        pending = ''
        last = Date.now()
      }
    }
  }
  const rest = decoder.decode()
  if (stream && (pending || rest)) onChunk(pending + rest)
  return out + rest
}

// An explicit article import must use a public HTTPS host. Pin the address
// used for TLS to the checked DNS result, and never follow a redirect.
function publicIP(ip) {
  const [a, b, c] = ip.split('.').map(Number)
  return (
    a > 0 &&
    a < 224 &&
    a !== 10 &&
    a !== 127 &&
    !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) &&
    !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113)
  )
}
async function article(raw, signal) {
  const url = new URL(raw)
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    raw.length > 4096 ||
    !/^[\w.-]+\.[a-z][-a-z0-9]*[a-z]$/i.test(url.hostname) ||
    /\.(?:local|localhost|internal|arpa)$/i.test(url.hostname)
  )
    throw Error('请输入公开 HTTPS 网页地址。')
  const { address } = await lookup(url.hostname, { family: 4 })
  if (!publicIP(address)) throw Error('只能读取公开网页。')
  signal.throwIfAborted()
  const res = await new Promise((resolve, reject) => {
    https
      .get(
        url,
        {
          agent: false,
          signal,
          family: 4,
          lookup: (_host, _opts, done) => done(null, address, 4),
          headers: { Accept: 'text/html, application/xhtml+xml, text/plain, text/markdown, application/pdf' },
        },
        resolve,
      )
      .on('error', () => reject(Error('无法读取网页，请粘贴正文。')))
  })
  const type = res.headers['content-type'] || ''
  const mime = type.split(';')[0].trim().toLowerCase()
  if (
    res.statusCode !== 200 ||
    !['text/html', 'text/markdown', 'text/plain', 'application/xhtml+xml', 'application/pdf'].includes(mime)
  ) {
    res.destroy()
    throw Error('请使用无需跳转的公开文字网页或 PDF。')
  }
  const limit = (mime === 'application/pdf' ? 24 : 4) * mb
  let size = 0
  const bytes = []
  for await (const part of res) {
    size += part.length
    if (size > limit) throw Error('网页或 PDF 过大，请改为分段粘贴。')
    bytes.push(part)
  }
  return { type, data: Buffer.concat(bytes).toString('base64') }
}

class Room {
  constructor(resources) {
    this.resources = resources
  }
  stop() {
    if (!this.child) return
    this.child.stdin.end()
    this.child.kill()
    this.child = undefined
  }
  start(lan) {
    this.stop()
    return new Promise((resolve, reject) => {
      const args = ['-web', path.join(this.resources, 'index.html'), '-parent']
      if (lan === true) args.push('-lan')
      const child = spawn(path.join(this.resources, 'zhitu-room.exe'), args, {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      })
      this.child = child
      let buffer = '',
        ready = false
      const failed = () => {
        clearTimeout(timer)
        if (this.child === child) this.stop()
        if (!ready) reject(Error('无法启动本机协作服务，请检查网络和应用文件。'))
      }
      const timer = setTimeout(failed, 9000)
      child.stdin.on('error', () => {})
      child.once('error', failed)
      child.once('exit', failed)
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (piece) => {
        if (ready) return
        buffer += piece
        if (buffer.length > 4096) return failed()
        if (!buffer.includes('\n')) return
        try {
          const reply = JSON.parse(buffer)
          if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(reply.local) || !/^[-\w]{43}$/.test(reply.secret))
            return failed()
          clearTimeout(timer)
          ready = true
          resolve(reply)
        } catch {
          failed()
        }
      })
    })
  }
}

class Jobs {
  #jobs = new Map()
  get busy() {
    return this.#jobs.size > 0
  }
  cancel(id) {
    this.#jobs.get(id)?.abort()
  }
  stop() {
    for (const item of this.#jobs.values()) item.abort()
  }
  async run(id, task, timeout = 300000) {
    if (typeof id !== 'string' || !/^[a-f0-9]{26}$/.test(id) || this.#jobs.has(id)) throw Error('请求编号无效。')
    const controller = new AbortController()
    this.#jobs.set(id, controller)
    const timer = setTimeout(() => controller.abort(), timeout)
    try {
      const result = await task(controller.signal)
      if (controller.signal.aborted) throw Error('已停止或处理超时。')
      return result
    } finally {
      clearTimeout(timer)
      this.#jobs.delete(id)
    }
  }
}
module.exports = { modelRequest, remoteLink, model, article, Room, Jobs, publicIP }
