'use strict'
const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const supported = [
  'xmind',
  'md',
  'markdown',
  'txt',
  'opml',
  'mm',
  'json',
  'xml',
  'docx',
  'xlsx',
  'pptx',
  'csv',
  'tsv',
]
const mb = 1024 * 1024
const ext = (file) => path.extname(file).slice(1).toLowerCase()
const reserved = /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?:[ .]|$)/i
function fileName(value) {
  if (typeof value !== 'string' || !value.trim() || /[\\/:*?"<>|\0-\x1f]/.test(value)) throw Error('文件名无效。')
  const base = value.trim().replace(/[. ]+$/, '')
  if (!base || base.length > 248) throw Error('请缩短文件名。')
  return reserved.test(base) ? '_' + base : base
}
function checkPath(file) {
  if (
    typeof file !== 'string' ||
    !path.isAbsolute(file) ||
    file.includes('\0') ||
    (process.platform === 'win32' && (!/^[a-z]:\\/i.test(file) || file.slice(2).includes(':')))
  )
    throw Error('请选择本机磁盘上的普通文件。')
  return file
}
async function version(file) {
  try {
    const s = await fs.lstat(checkPath(file), { bigint: true })
    if (!s.isFile() || s.isSymbolicLink()) throw Error('请选择普通文件，不能使用文件夹或符号链接。')
    return { code: [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':'), size: Number(s.size) }
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}
const changed = () => Error('文件已在其他程序中修改或移动，请另存副本。')
async function atomic(file, bytes, expected, createOnly = false, signal) {
  const tmp = path.join(path.dirname(checkPath(file)), '.zhitu-' + randomUUID() + '.tmp')
  const handle = await fs.open(tmp, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(bytes)
      await handle.sync()
    } finally {
      await handle.close()
    }
    signal?.throwIfAborted()
    if (createOnly) {
      // Publish a new name without replacing a concurrently created file.
      try {
        await fs.link(tmp, file)
      } catch (error) {
        // Some USB drives use exFAT or FAT and do not support hard links.
        if (!['EPERM', 'ENOTSUP', 'ENOSYS', 'EINVAL', 'UNKNOWN'].includes(error.code)) throw error
        signal?.throwIfAborted()
        await fs.copyFile(tmp, file, fs.constants.COPYFILE_EXCL)
      }
    } else {
      if (expected !== undefined && (await version(file))?.code !== expected) throw changed()
      await fs.rename(tmp, file)
    }
  } finally {
    await fs.unlink(tmp).catch(() => {})
  }
}
function readBase64(value, limit) {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 4 * Math.ceil(limit / 3) ||
    value.length % 4 ||
    /[^a-zA-Z0-9+/=]/.test(value) ||
    value.slice(0, -2).includes('=')
  )
    throw Error('文件内容无效或过大。')
  const data = Buffer.from(value, 'base64')
  if (!data.length || data.length > limit) throw Error('文件过大。')
  return data
}
class Documents {
  #tokens = new Map()
  #grant(file, version) {
    const key = randomUUID()
    this.#tokens.set(key, { file, version })
    if (this.#tokens.size > 128) this.#tokens.delete(this.#tokens.keys().next().value)
    return key
  }
  async read(file) {
    if (!supported.includes(ext(file))) throw Error('请选择 Xmind、Office、大纲或文本文件。')
    const before = await version(file)
    if (!before) throw Error('未找到文件。')
    if (before.size > 128 * mb) throw Error('文件超过 128 MB，请拆分后再打开。')
    const bytes = await fs.readFile(file)
    if ((await version(file))?.code !== before.code) throw changed()
    const result = { name: path.basename(file), data: bytes.toString('base64') }
    if (ext(file) === 'xmind') result.token = this.#grant(file, before.code)
    return result
  }
  // Only a native picker or a previously granted xmind token can select the
  // destination. A renderer-provided name is never interpreted as a path.
  async save({ name, data, token }, pick) {
    const suggestion = fileName(name)
    const map = ext(suggestion) === 'xmind'
    const bytes = readBase64(data, 384 * mb)
    const grant = map && token ? this.#tokens.get(token) : undefined
    let file, previous
    if (grant) {
      const current = await version(grant.file)
      if (current?.code === grant.version) {
        file = grant.file
        previous = current
        if (current.size === bytes.length && (await fs.readFile(file)).equals(bytes)) {
          if ((await version(file))?.code !== grant.version) throw changed()
          return { name: path.basename(file), token, unchanged: true }
        }
      }
    }
    if (!file) {
      const conflict = Boolean(grant)
      file = await pick(suggestion, conflict)
      if (!file) return null
      checkPath(file)
      if (conflict && path.resolve(file).toLowerCase() === path.resolve(grant.file).toLowerCase()) throw changed()
      if (ext(suggestion) && ext(file) !== ext(suggestion)) throw Error('文件扩展名与所选格式不一致。')
      previous = await version(file)
    }
    await atomic(file, bytes, previous?.code, !previous)
    const answer = { name: path.basename(file) }
    if (map) {
      const current = await version(file)
      if (!current) throw changed()
      answer.token = this.#grant(file, current.code)
      if (token) this.#tokens.delete(token)
    }
    return answer
  }
}

class Drafts {
  constructor(root) {
    this.dir = path.join(root, 'Drafts')
  }
  file(key) {
    if (typeof key !== 'string' || !/^[a-f0-9]{26}$/.test(key)) throw Error('草稿编号无效。')
    return path.join(this.dir, key + '.draft')
  }
  async store(info, data) {
    const file = this.file(info?.key)
    const header = JSON.stringify(info)
    if (Buffer.byteLength(header) >= 32768 || typeof data !== 'string' || !data) throw Error('草稿信息无效。')
    await fs.mkdir(this.dir, { recursive: true })
    await atomic(file, header + '\n' + data)
  }
  async load(key) {
    const file = this.file(key)
    if (!(await version(file))) throw Error('未找到草稿。')
    const text = await fs.readFile(file, 'utf8')
    const newline = text.indexOf('\n')
    if (newline < 0 || JSON.parse(text.slice(0, newline)).key !== key) throw Error('草稿索引损坏。')
    return text.slice(newline + 1)
  }
  async list() {
    const files = await fs.readdir(this.dir, { withFileTypes: true }).catch((err) => {
      if (err.code === 'ENOENT') return []
      throw err
    })
    const results = [],
      header = Buffer.alloc(32768)
    for (const entry of files) {
      if (!entry.isFile() || !/^[a-f0-9]{26}\.draft$/.test(entry.name)) continue
      let handle
      try {
        handle = await fs.open(path.join(this.dir, entry.name), 'r')
        const { bytesRead } = await handle.read(header, 0, header.length, 0)
        const end = header.subarray(0, bytesRead).indexOf(10)
        if (end < 1) continue
        const info = JSON.parse(header.toString('utf8', 0, end))
        if (info.key + '.draft' === entry.name && typeof info.name === 'string') results.push(info)
      } catch {
        /* One damaged entry must not hide the rest of the library. */
      } finally {
        await handle?.close()
      }
    }
    return results
  }
  async remove(key) {
    await fs.unlink(this.file(key))
  }
}
module.exports = { Documents, Drafts, mb, supported, fileName, checkPath, readBase64, version, atomic }
