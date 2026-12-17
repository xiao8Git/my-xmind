import { MB } from './archive'
import { imageType, fromBase64, toBase64 } from './assets'
import { native } from './bridge'
import { vectorPreview } from './svg-image'
import { id } from '../core/model'

export function canvasFor(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('无法处理图片，请降低分辨率后重试。')
  return ctx
}
export async function readPhoto(data: Uint8Array, signal: AbortSignal, limit = 1600, white = false) {
  signal.throwIfAborted()
  if (!data.byteLength || data.byteLength > 24 * MB) throw new Error('请选择 24 MB 以内的图片。')
  const type = imageType(data)
  if (
    !type ||
    !['image/png', 'image/jpeg', 'image/webp', 'image/bmp', 'image/gif', 'image/svg+xml', 'image/x-icon'].includes(
      type,
    )
  )
    throw new Error('读图支持 PNG、JPG、WebP、GIF、BMP 和静态 SVG。')
  if (type === 'image/svg+xml') data = vectorPreview(data)!
  const url = URL.createObjectURL(new Blob([new Uint8Array(data)], { type }))
  try {
    const pic = new Image()
    pic.src = url
    await pic.decode().catch(() => {
      throw new Error('图片无法解码，请检查格式或重新生成。')
    })
    signal.throwIfAborted()
    if (!pic.naturalWidth || !pic.naturalHeight || pic.naturalWidth * pic.naturalHeight > 70_000_000)
      throw new Error('分辨率过高，请裁剪图片。')
    const ratio = Math.min(1, limit / Math.max(pic.naturalWidth, pic.naturalHeight))
    const ctx = canvasFor(
      Math.max(1, Math.round(pic.naturalWidth * ratio)),
      Math.max(1, Math.round(pic.naturalHeight * ratio)),
    )
    if (white) {
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    }
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(pic, 0, 0, ctx.canvas.width, ctx.canvas.height)
    return ctx.canvas
  } finally {
    URL.revokeObjectURL(url)
  }
}
export function pngData(canvas: HTMLCanvasElement) {
  const url = canvas.toDataURL('image/png')
  if (!url.startsWith('data:image/png;base64,')) throw new Error('无法生成图片。')
  return fromBase64(url.split(',')[1])
}
export function pixelsOf(canvas: HTMLCanvasElement) {
  return canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
}
export function assertVisible(image: ImageData) {
  for (let i = 3; i < image.data.length; i += 4) if (image.data[i] > 8) return image
  throw new Error('没有可见的主体，请降低容差或重新选取背景。')
}
export async function extractSubject(photo: HTMLCanvasElement, signal: AbortSignal) {
  signal.throwIfAborted()
  const requestId = id()
  const cancel = () => void native('cancelModel', { requestId }).catch(() => {})
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const result = await native<string>('cutout', { requestId, image: toBase64(pngData(photo)) })
    signal.throwIfAborted()
    const canvas = await readPhoto(fromBase64(result), signal)
    assertVisible(pixelsOf(canvas))
    return canvas
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
export type SamplePoint = { x: number; y: number }
// Compare against a fixed source color instead of the previous pixel. This
// keeps a gradual change in shade from traversing the entire foreground.
export function eraseBackground(
  { data, width, height }: Pick<ImageData, 'data' | 'width' | 'height'>,
  tolerance: number,
  seed?: SamplePoint,
) {
  const n = width * height
  if (n > 2048 * 2048 || n < 1 || data.length !== 4 * n) throw new Error('图片尺寸无效。')
  const result = new Uint8ClampedArray(data)
  const distance = (i: number, j: number) =>
    Math.max(
      Math.abs(data[4 * i] - data[4 * j]),
      Math.abs(data[4 * i + 1] - data[4 * j + 1]),
      Math.abs(data[4 * i + 2] - data[4 * j + 2]),
    )
  const pick = (x: number, y: number) =>
    Math.max(0, Math.min(height - 1, Math.floor(y))) * width + Math.max(0, Math.min(width - 1, Math.floor(x)))
  // The medoid of opaque border samples is more resistant to a subject that
  // coincides with one corner than taking the mean or always using (0,0).
  const edges: number[] = []
  for (let k = 0; k <= 8; k++) {
    const x = ((width - 1) * k) / 8,
      y = ((height - 1) * k) / 8
    edges.push(pick(x, 0), pick(x, height - 1), pick(0, y), pick(width - 1, y))
  }
  const samples = edges.filter((i) => data[i * 4 + 3] >= 128)
  if (!seed && !samples.length) throw new Error('边缘已透明。可点击图片，指定其他要去除的底色。')
  const cost = (i: number) => samples.reduce((sum, j) => sum + Math.min(64, distance(i, j)), 0)
  const key = seed ? pick(seed.x, seed.y) : samples.reduce((a, b) => (cost(a) <= cost(b) ? a : b))
  if (data[4 * key + 3] === 0) throw new Error('请点击不透明的背景区域。')
  const seen = new Uint8Array(n),
    queue = new Int32Array(n)
  let head = 0,
    tail = 0
  const threshold = Math.round(Math.min(100, Math.max(0, tolerance)) * 2.55)
  const feather = threshold === 0 ? 0 : Math.min(22, Math.ceil(threshold * 0.55))
  function visit(i: number) {
    if (seen[i]) return
    seen[i] = 1
    if (!data[i * 4 + 3]) return
    const d = distance(i, key)
    if (d > threshold) {
      if (d < threshold + feather) {
        const alpha = (d - threshold) / feather
        result[i * 4 + 3] = data[i * 4 + 3] * alpha
        for (let k = 0; k < 3; k++) result[i * 4 + k] = (data[i * 4 + k] - data[4 * key + k] * (1 - alpha)) / alpha
      }
      return
    }
    result.fill(0, 4 * i, 4 * i + 4)
    queue[tail++] = i
  }
  if (seed) visit(key)
  else {
    for (let x = 0; x < width; x++) {
      visit(x)
      visit(n - width + x)
    }
    for (let y = 0; y < n; y += width) {
      visit(y)
      visit(y + width - 1)
    }
  }
  while (head < tail) {
    const i = queue[head++]
    if (i % width > 0) visit(i - 1)
    if ((i + 1) % width !== 0) visit(i + 1)
    if (i >= width) visit(i - width)
    if (i + width < n) visit(i + width)
  }
  return result
}
export function removeBackground(photo: HTMLCanvasElement, tolerance: number, seed?: SamplePoint) {
  const { width, height } = photo
  const pixels = assertVisible(new ImageData(eraseBackground(pixelsOf(photo), tolerance, seed), width, height))
  const ctx = canvasFor(width, height)
  ctx.putImageData(pixels, 0, 0)
  return ctx.canvas
}
export function addStickerBorder(source: HTMLCanvasElement, color: string) {
  const { width, height } = source
  const radius = Math.max(2, Math.round(Math.min(width, height) * 0.024))
  const pad = radius + 2
  const ctx = canvasFor(width + 2 * pad, height + 2 * pad)
  for (let i = 0; i < 48; i++) {
    const a = (i * Math.PI) / 24
    ctx.drawImage(source, pad + radius * Math.cos(a), pad + radius * Math.sin(a))
  }
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = color
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  ctx.globalCompositeOperation = 'source-over'
  ctx.drawImage(source, pad, pad)
  return ctx.canvas
}

export function keepProportions(photo: HTMLCanvasElement, w: number, h: number) {
  if (!Number.isFinite(w / h) || w <= 0 || h <= 0) throw new Error('原图尺寸无效，请取消保留原图尺寸。')
  if (Math.abs(w / h - photo.width / photo.height) < 0.0001) return photo
  const edge = Math.max(1024, photo.width, photo.height)
  const scale = edge / Math.max(w, h)
  const ctx = canvasFor(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)))
  const ratio = Math.min(ctx.canvas.width / photo.width, ctx.canvas.height / photo.height)
  const width = ratio * photo.width,
    height = ratio * photo.height
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(photo, (ctx.canvas.width - width) / 2, (ctx.canvas.height - height) / 2, width, height)
  return ctx.canvas
}
