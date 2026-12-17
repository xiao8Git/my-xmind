import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { PDFDocument } from 'pdf-lib'
import { type Assets, type Sheet, type Topic } from '../core/model'
import { layout, type Scene } from '../view/layout'
import { Drawing } from '../view/Drawing'
import { inflate } from '../view/measure'
import { fromBase64 } from './assets'
import { utf8 } from './archive'

export function drawSVG(scene: Scene, assets: Assets, options: { padding?: number; transparent?: boolean } = {}) {
  const { x, y, w, h } = inflate(scene.bounds, options.padding ?? 40)
  const target = document.createElement('div')
  const root = createRoot(target)
  flushSync(() =>
    root.render(
      <svg viewBox={[x, y, w, h].join(' ')} width={Math.ceil(w)} height={Math.ceil(h)}>
        {!options.transparent && <rect x={x} y={y} width={w} height={h} fill={scene.background} />}
        <Drawing scene={scene} assets={assets} />
      </svg>,
    ),
  )
  const xml = new XMLSerializer().serializeToString(target.firstElementChild!)
  root.unmount()
  return { xml, w, h }
}
export async function raster(image: ReturnType<typeof drawSVG>, scale = 2, limit = 12000) {
  const factor = Math.min(scale, limit / image.w, limit / image.h, Math.sqrt(42e6 / (image.w * image.h)))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.w * factor))
  canvas.height = Math.max(1, Math.round(image.h * factor))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('图片过大，请分支导出。')
  const img = new Image()
  const href = URL.createObjectURL(new Blob([image.xml], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    img.src = href
    await img.decode()
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const raw = canvas.toDataURL('image/png')
    if (!raw.startsWith('data:image/png;base64,')) throw new Error('图像尺寸过大，请降低导出倍数。')
    return fromBase64(raw.split(',')[1])
  } finally {
    URL.revokeObjectURL(href)
    canvas.width = 1
    canvas.height = 1
  }
}
export async function thumbnail(sheet: Sheet, assets: Assets) {
  try {
    const scene = layout(sheet)
    if (scene.nodes.length > 1600) return undefined
    return await raster(drawSVG(scene, assets, { padding: 36 }), 1, 600)
  } catch {
    return undefined
  }
}
export interface RenderOptions {
  scale: number
  transparent: boolean
  branch?: Topic
  padding: number
}
export async function renderFiles(
  format: 'png' | 'svg' | 'pdf',
  sheets: Sheet[],
  assets: Assets,
  opts: RenderOptions,
) {
  const make = (s: Sheet) =>
    drawSVG(layout(s, opts.branch), assets, {
      padding: opts.padding,
      transparent: opts.transparent && format !== 'pdf',
    })
  if (format === 'svg') return utf8(make(sheets[0]).xml)
  if (format === 'png') return raster(make(sheets[0]), opts.scale)
  const pdf = await PDFDocument.create()
  pdf.setProducer('Zhitu')
  for (const s of sheets) {
    const image = make(s)
    const ratio = Math.min(1, 14000 / Math.max(image.w, image.h))
    const w = image.w * ratio,
      h = image.h * ratio
    const page = pdf.addPage([w, h])
    const pic = await pdf.embedPng(await raster(image, opts.scale))
    page.drawImage(pic, { x: 0, y: 0, width: w, height: h })
  }
  return pdf.save()
}
