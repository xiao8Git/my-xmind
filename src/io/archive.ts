import { unzipSync, zipSync, strToU8 } from 'fflate'
import type { Assets } from '../core/model'

export const MB = 1024 * 1024
export const FILE_LIMIT = 128 * MB
export const MAX_RAW = 256 * MB
export const MAX_PARTS = 8192
export const MAX_CONTENT = 32 * MB
export const utf8 = strToU8
export function decode(data: Uint8Array) {
  const encoding =
    data[0] === 255 && data[1] === 254 ? 'utf-16le' : data[0] === 254 && data[1] === 255 ? 'utf-16be' : 'utf-8'
  return new TextDecoder(encoding).decode(data)
}
export function checkPath(name: string) {
  if (
    !name ||
    name.length > 2048 ||
    name.startsWith('/') ||
    /^[a-z]:/i.test(name) ||
    /[\\\x00-\x1f]/.test(name) ||
    name.split('/').some((n) => n === '..' || n === '__proto__' || n === 'constructor' || n === 'prototype')
  ) {
    throw new Error('文件包内含无效的资源路径。')
  }
}
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n
})
function crc(data: Uint8Array) {
  let n = -1
  for (let k = 0; k < data.length; k++) n = table[(n ^ data[k]) & 255] ^ (n >>> 8)
  return (n ^ -1) >>> 0
}
function inspectZip(data: Uint8Array) {
  const corrupt = new Error('压缩包不完整或已损坏，请重新获取 .xmind 文件。')
  if (data.byteLength > FILE_LIMIT) throw new Error('文件大于 128 MB，请先拆分工作表或压缩图片。')
  if (data.length < 22 || data[0] !== 80 || data[1] !== 75)
    throw new Error('请选择有效的 .xmind 文件。加密文件请先在 Xmind 中解密。')
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const u32 = (i: number) => view.getUint32(i, true)
  const u16 = (i: number) => view.getUint16(i, true)
  let end = data.length - 22
  while (end > 0 && end >= data.length - 65557 && u32(end) !== 0x06054b50) end--
  if (end < 1 || u32(end) !== 0x06054b50) throw corrupt
  if (u16(end + 4) || u16(end + 6) || u16(end + 10) === 65535 || u32(end + 16) === 0xffffffff) {
    throw new Error('暂不支持分卷或 ZIP64 文件。')
  }
  const count = u16(end + 10)
  if (count > MAX_PARTS) throw new Error('压缩包内的文件数量过多。')
  let offset = u32(end + 16),
    size = 0
  const checks: ZipPart[] = []
  const directory = offset
  if (directory > end || u32(end + 12) + directory > end || u16(end + 20) + end + 22 > data.byteLength)
    throw corrupt
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || u32(offset) !== 0x02014b50) throw corrupt
    if (u16(offset + 8) & 1) throw new Error('文件已加密，请先在 Xmind 中另存为未加密的副本。')
    const stored = u32(offset + 20),
      raw = u32(offset + 24)
    const local = u32(offset + 42)
    if (
      local + 30 > end ||
      u32(local) !== 0x04034b50 ||
      local + 30 + u16(local + 26) + u16(local + 28) + stored > end
    )
      throw corrupt
    size += raw
    if (raw > FILE_LIMIT || size > MAX_RAW || (!u16(offset + 10) && stored !== raw))
      throw new Error('文件解压后过大或大小异常。')
    const length = u16(offset + 28)
    const next = offset + 46 + length + u16(offset + 30) + u16(offset + 32)
    const headerEnd = local + 30 + u16(local + 26) + u16(local + 28)
    let limit = headerEnd + stored
    if (u16(offset + 8) & 8) limit += limit + 4 <= directory && u32(limit) === 0x08074b50 ? 16 : 12
    if (limit > directory || next > end || u16(local + 6) & 1 || u16(local + 8) !== u16(offset + 10)) throw corrupt
    const pathBytes = data.subarray(offset + 46, offset + 46 + length)
    if (u16(local + 26) !== length || !pathBytes.every((x, k) => data[local + 30 + k] === x)) throw corrupt
    const name =
      u16(offset + 8) & 2048 ? decode(pathBytes) : Array.from(pathBytes, (c) => String.fromCharCode(c)).join('')
    checkPath(name)
    checks.push({
      name,
      size: raw,
      crc: u32(offset + 16),
      body: data.subarray(local, limit),
      entry: data.subarray(offset, next),
    })
    offset = next
  }
  return { checks, comment: data.subarray(end + 22, end + 22 + u16(end + 20)) }
}
interface ZipPart {
  name: string
  size: number
  crc: number
  body: Uint8Array
  entry: Uint8Array
}
export function unpack(data: Uint8Array): Assets {
  const { checks } = inspectZip(data)
  const files = new Map<string, (typeof checks)[number]>()
  let i = 0
  const raw = unzipSync(data, {
    filter: (part) => {
      checkPath(part.name)
      const expected = checks[i++]
      if (!expected || expected.size !== part.originalSize || files.has(part.name))
        throw new Error('文件包的目录不完整或存在重复条目。')
      if (
        /^(?:content|manifest|metadata|styles|zhitu)\.(?:json|xml)$/i.test(part.name) &&
        part.originalSize > MAX_CONTENT
      )
        throw new Error('导图数据超过 32 MB，建议先拆分工作表。')
      if (part.name.endsWith('/')) return false
      files.set(part.name, expected)
      return true
    },
  })
  for (const [name, check] of files) {
    if (raw[name]?.length !== check.size || crc(raw[name]) !== check.crc)
      throw new Error('文件校验失败，可能已损坏：' + name)
  }
  return raw
}
function limits(files: Assets) {
  const entries = Object.entries(files)
  if (entries.length > MAX_PARTS || entries.reduce((sum, [, v]) => sum + v.length, 0) > MAX_RAW)
    throw new Error('资源过多，请删除部分附件后重试。')
  for (const [key, data] of entries) {
    checkPath(key)
    if (
      data.length > FILE_LIMIT ||
      (/^(?:content|manifest|metadata|styles|zhitu)\.(?:json|xml)$/i.test(key) && data.length > MAX_CONTENT)
    )
      throw new Error('内容超过文件限制，请先拆分导图。')
  }
}
export function pack(files: Assets) {
  limits(files)
  const archive = zipSync(files, { level: 5 })
  if (archive.byteLength > FILE_LIMIT) throw new Error('导图大于 128 MB，请先压缩附件。')
  return archive
}

// A member copied from the validated source retains compressed bytes, flags,
// dates, extra fields and comments. Only its central directory offset moves.
export function repack(source: Uint8Array, original: Assets, output: Assets) {
  limits(output)
  const { checks, comment } = inspectZip(source)
  const seen = new Set<string>()
  const changed: Assets = Object.create(null)
  for (const [name, bytes] of Object.entries(output)) {
    const before = original[name]
    if (before !== bytes && (!before || before.length !== bytes.length || !bytes.every((v, i) => before[i] === v)))
      changed[name] = bytes
  }
  const replacements = Object.keys(changed).length ? inspectZip(pack(changed)).checks : []
  const fresh = new Map(replacements.map((p) => [p.name, p]))
  const entries: ZipPart[] = []
  for (const part of checks) {
    if (part.name.endsWith('/')) {
      entries.push(part)
      continue
    }
    if (!Object.hasOwn(output, part.name)) continue
    const next = fresh.get(part.name)
    if (Object.hasOwn(changed, part.name) && !next) throw new Error('资源文件名编码不一致，无法安全更新文件。')
    entries.push(next ?? part)
    seen.add(part.name)
  }
  if (Object.keys(original).some((key) => Object.hasOwn(output, key) && !seen.has(key)))
    throw new Error('无法匹配原文件的资源目录。')
  for (const part of replacements) if (!seen.has(part.name)) entries.push(part)
  if (entries.length > MAX_PARTS) throw new Error('文件条目过多。')
  const bodySize = entries.reduce((n, e) => n + e.body.length, 0)
  const directorySize = entries.reduce((n, e) => n + e.entry.length, 0)
  const total = bodySize + directorySize + 22 + comment.length
  if (total > FILE_LIMIT) throw new Error('导图大于 128 MB，请先压缩附件。')
  const data = new Uint8Array(total)
  const view = new DataView(data.buffer)
  let offset = 0,
    dir = bodySize
  for (const e of entries) {
    data.set(e.body, offset)
    data.set(e.entry, dir)
    view.setUint32(dir + 42, offset, true)
    offset += e.body.length
    dir += e.entry.length
  }
  view.setUint32(dir, 0x06054b50, true)
  view.setUint16(dir + 8, entries.length, true)
  view.setUint16(dir + 10, entries.length, true)
  view.setUint32(dir + 12, directorySize, true)
  view.setUint32(dir + 16, bodySize, true)
  view.setUint16(dir + 20, comment.length, true)
  data.set(comment, dir + 22)
  return data
}
