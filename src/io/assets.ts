import { type Assets, id } from '../core/model'
import { MB } from './archive'
import { vectorPreview } from './svg-image'
export function toBase64(bytes: Uint8Array) {
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += 0x6000) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 0x6000)))
  return btoa(chunks.join(''))
}
export function fromBase64(data: string): Uint8Array<ArrayBuffer> {
  const encoded = atob(data)
  const bytes = new Uint8Array(encoded.length)
  for (let i = 0; i < encoded.length; i++) bytes[i] = encoded.charCodeAt(i)
  return bytes
}
export function assetPath(src: string) {
  const name = src.replace(/^(?:xap:|xmind-resource:|file:)(?:\/\/?)?/i, '')
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}
export function fileBytes(src: string, assets: Assets) {
  const p = assetPath(src)
  return Object.hasOwn(assets, p) ? assets[p] : undefined
}
export function imageType(b: Uint8Array) {
  if (b[0] === 137 && b[1] === 80 && b[2] === 78 && b[3] === 71) return 'image/png'
  if (b[0] === 255 && b[1] === 216 && b[2] === 255) return 'image/jpeg'
  if (b[0] === 71 && b[1] === 73 && b[2] === 70) return 'image/gif'
  if (b[0] === 82 && b[1] === 73 && b[8] === 87 && b[9] === 69) return 'image/webp'
  if (b[0] === 66 && b[1] === 77) return 'image/bmp'
  if (b.length > 22 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0 && (b[4] || b[5]))
    return 'image/x-icon'
  if (vectorPreview(b)) return 'image/svg+xml'
}
export function assetMime(path: string) {
  const ext = path.split('.').at(-1)?.toLowerCase() ?? ''
  const types: Record<string, string> = {
    xml: 'text/xml',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    bmp: 'image/bmp',
    gif: 'image/gif',
    webp: 'image/webp',
    ico: 'image/x-icon',
    svg: 'image/svg+xml',
    pdf: 'application/pdf',
    m4a: 'audio/mp4',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    txt: 'text/plain',
  }
  return Object.hasOwn(types, ext) ? types[ext] : 'application/octet-stream'
}
const cache = new WeakMap<Uint8Array, string>()
export function imageURL(src: string, assets: Assets) {
  let data = fileBytes(src, assets)
  if (!data && src.length < 11.2 * MB && /^data:image\/svg\+xml;base64,/i.test(src)) {
    try {
      data = fromBase64(src.slice(src.indexOf(',') + 1))
    } catch {
      return
    }
  }
  if (!data) return /^data:image\/(png|jpeg|gif|webp);base64,/i.test(src) ? src : undefined
  const existing = cache.get(data)
  if (existing) return existing
  const type = imageType(data)
  if (!type) return
  const url = 'data:' + type + ';base64,' + toBase64(type === 'image/svg+xml' ? vectorPreview(data)! : data)
  cache.set(data, url)
  return url
}
export async function importAsset(file: File, image: boolean) {
  if (file.size > 48 * MB) throw new Error('单个附件最大为 48 MB。')
  let data: Uint8Array = new Uint8Array(await file.arrayBuffer())
  const type = image ? imageType(data) : undefined
  if (type === 'image/svg+xml') data = vectorPreview(data)!
  if (image && !type) throw new Error('可插入 PNG、JPG、GIF、BMP、WebP 或静态 SVG 图片。')
  const suffix = (
    image
      ? type === 'image/svg+xml'
        ? 'svg'
        : type === 'image/x-icon'
          ? 'ico'
          : type!.split('/')[1]
      : (file.name.split('.').pop() ?? 'bin')
  )
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 12)
  const path = 'resources/' + id() + '.' + (suffix || 'bin'),
    src = 'xap:' + path
  if (!image) return { data, path, src, name: file.name }
  const pic = new Image()
  pic.src = imageURL(src, { [path]: data })!
  await pic.decode()
  if (!(pic.naturalWidth && pic.naturalHeight)) throw new Error('无法读取图片尺寸。')
  const factor = Math.min(1, 240 / pic.naturalWidth, 160 / pic.naturalHeight)
  return {
    data,
    path,
    src,
    name: file.name,
    width: Math.max(1, Math.round(pic.naturalWidth * factor)),
    height: Math.max(1, Math.round(pic.naturalHeight * factor)),
  }
}
