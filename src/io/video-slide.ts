import type { VideoSlide, VideoTheme } from '../core/video'
import type { Assets } from '../core/model'
import { imageURL } from './assets'

const pad = (n: number) => String(n).padStart(2, '0')
const themes = {
  light: { bg: '#ffffff', ink: '#19253c', muted: '#647390', line: '#e3e8f3', picture: '#f5f7fc' },
  dark: { bg: '#142036', ink: '#f4f8ff', muted: '#b6c5dd', line: '#31425c', picture: '#243652' },
  paper: { bg: '#fdf8ee', ink: '#42372e', muted: '#856f5d', line: '#ecdfc8', picture: '#f7eddc' },
}
function accent(value: string, theme: VideoTheme) {
  if (theme === 'paper') return '#aa5328'
  if (!/^#[0-9a-f]{6}$/i.test(value)) return theme === 'dark' ? '#9bb6ff' : '#455ddb'
  const rgb = [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16))
  const lum = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722
  const mix =
    theme === 'dark'
      ? Math.max(0.2, (180 - lum) / Math.max(1, 255 - lum))
      : Math.max(0, 1 - 123 / Math.max(1, lum))
  return 'rgb(' + rgb.map((n) => Math.round(n * (1 - mix) + (theme === 'dark' ? 255 : 0) * mix)).join(',') + ')'
}
function font(ctx: CanvasRenderingContext2D, size: number, bold: boolean) {
  ctx.font =
    (bold ? '600 ' : '400 ') +
    size +
    'px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif'
}
function lines(ctx: CanvasRenderingContext2D, chars: string[], w: number, limit: number) {
  const result: string[] = []
  let line = ''
  for (const ch of chars) {
    if (ch === '\n' || (line && ctx.measureText(line + ch).width > w)) {
      result.push(line)
      if (result.length >= limit) return undefined
      line = ''
    }
    if (!line && /\s/.test(ch)) continue
    line += ch
  }
  if (line) result.push(line)
  return result
}
function block(
  ctx: CanvasRenderingContext2D,
  raw: string,
  x: number,
  center: number,
  w: number,
  h: number,
  size: number,
  min: number,
  bold = true,
) {
  const text = raw.trim().replace(/\s+/g, ' ')
  const chars =
    typeof Intl.Segmenter === 'function'
      ? Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (s) => s.segment)
      : Array.from(text)
  for (let pt = size; pt >= min; pt -= 1) {
    font(ctx, pt, bold)
    const lineH = pt * 1.35
    const result = lines(ctx, chars, w, Math.max(1, Math.floor(h / lineH)))
    if (!result) continue
    result.forEach((line, i) => ctx.fillText(line, x, center + (i - (result.length - 1) / 2) * lineH, w))
    return
  }
  throw new Error('标题或要点过长，请先分成几段。')
}
function trim(ctx: CanvasRenderingContext2D, value: string, w: number) {
  if (ctx.measureText(value).width <= w) return value
  const chars = Array.from(value).slice(-140)
  while (chars.length && ctx.measureText('…' + chars.join('')).width > w) chars.shift()
  return '…' + chars.join('')
}
export async function drawVideoSlide(
  page: VideoSlide,
  assets: Assets,
  index: number,
  total: number,
  width: number,
  theme: VideoTheme,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const surface = document.createElement('canvas')
  surface.width = width
  surface.height = (width * 9) / 16
  const ctx = surface.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('无法绘制视频画面。')
  ctx.scale(width / 1280, width / 1280)
  ctx.textBaseline = 'middle'
  const colors = themes[theme]
  const tint = accent(page.tint, theme)
  ctx.fillStyle = colors.bg
  ctx.fillRect(0, 0, 1280, 720)
  const rectangle = (x: number, y: number, w: number, h: number, r: number, color: string) => {
    ctx.fillStyle = color
    ctx.beginPath()
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r)
    else ctx.rect(x, y, w, h)
    ctx.fill()
  }
  const heading = page.path || page.title
  rectangle(84, 50, 26, 6, 3, tint)
  ctx.fillStyle = colors.muted
  font(ctx, 19, true)
  ctx.fillText(trim(ctx, heading, 914), 129, 54)
  ctx.textAlign = 'right'
  ctx.fillText(pad(index + 1) + '   /   ' + pad(total), 1196, 54)
  ctx.textAlign = 'left'
  rectangle(84, 658, 1112, 4, 2, colors.line)
  rectangle(84, 658, (1112 * (index + 1)) / total, 4, 2, tint)

  let pic: HTMLImageElement | undefined
  if (page.image) {
    const url = imageURL(page.image, assets)
    if (!url) throw new Error('主题图片不可用，请检查图片资源。')
    pic = new Image()
    pic.src = url
    await pic.decode().catch(() => {
      throw new Error('无法读取主题图片。')
    })
    signal.throwIfAborted()
  }
  const points = page.points
  const big = !points.length
  const textWidth = pic ? 650 : 1112
  ctx.fillStyle = colors.ink
  block(ctx, page.title, 84, big ? 350 : 164, big ? textWidth : 1112, big ? 430 : 142, big ? 78 : 58, 21)
  if (pic) {
    const size = big ? 420 : 384,
      x = 1196 - size,
      y = big ? 146 : 248
    rectangle(x, y, size, size, 32, colors.picture)
    const ratio = Math.min((size - 46) / pic.naturalWidth, (size - 46) / pic.naturalHeight)
    const w = pic.naturalWidth * ratio,
      h = pic.naturalHeight * ratio
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(pic, x + (size - w) / 2, y + (size - h) / 2, w, h)
  }
  if (!big) {
    const spacing = Math.min(146, 393 / points.length)
    const top = 432 - (spacing * points.length) / 2
    for (let i = 0; i < points.length; i++) {
      const center = top + spacing * (i + 0.5)
      if (i) rectangle(84, top + i * spacing - 0.6, textWidth, 1.2, 0, colors.line)
      ctx.save()
      ctx.globalAlpha = 0.1
      rectangle(84, center - 24, 54, 48, 13, tint)
      ctx.restore()
      ctx.fillStyle = tint
      font(ctx, 21, true)
      ctx.fillText(pad(i + 1), 98, center + 1)
      ctx.fillStyle = colors.ink
      block(ctx, points[i], 164, center, textWidth - 80, spacing - 14, points.length <= 2 ? 38 : 32, 16, false)
    }
  }
  return surface
}
