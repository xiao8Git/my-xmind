import PptxGenJS from 'pptxgenjs'
import { type Script, scriptSlides, pointSize, titleSize, visualLength } from '../core/manuscript'
import { slidesFor, brief } from '../core/pitch'
import { type Assets, type Sheet } from '../core/model'
import { officeFont } from './office'
import { imageURL } from './assets'

const trim = (value: string, max: number) =>
  Array.from(value).length > max
    ? Array.from(value)
        .slice(0, max - 1)
        .join('') + '…'
    : value
const num = (n: number) => String(n).padStart(2, '0')
export async function powerpoint(sheets: Sheet[], assets: Assets, title: string) {
  const presentation = new PptxGenJS()
  presentation.layout = 'LAYOUT_WIDE'
  presentation.author = '枝图'
  presentation.title = title
  presentation.subject = '思维导图'
  const fontFace = officeFont
  presentation.theme = { headFontFace: fontFace, bodyFontFace: fontFace }
  const pages = sheets.flatMap((sheet) => slidesFor(sheet).map((s) => ({ ...s, sheet })))
  if (pages.length > 600) throw new Error('超过 600 页，请选中分支分批导出。')
  for (const [i, s] of pages.entries()) {
    const slide = presentation.addSlide()
    const tint = s.tint.slice(1)
    const text = { fontFace, margin: 0, color: '202D43', breakLine: false, fit: 'shrink' as const }
    slide.background = { color: 'FFFFFF' }
    slide.addText(trim([s.sheet.title, ...s.path].join('    /    '), 84), {
      ...text,
      objectName: 'ZT Breadcrumb',
      x: 0.89,
      y: 0.51,
      w: 10.9,
      h: 0.36,
      fontSize: 12,
      bold: true,
      color: tint,
    })
    slide.addText(num(i + 1) + '  /  ' + num(pages.length), {
      ...text,
      objectName: 'ZT Page',
      x: 11,
      y: 0.51,
      w: 1.42,
      h: 0.36,
      fontSize: 12,
      align: 'right',
      color: '71809B',
    })
    slide.addText(trim(s.topic.title, 88) + (s.part > 1 ? '  (' + s.part + ')' : ''), {
      ...text,
      x: 0.86,
      y: 1.08,
      w: 11.65,
      h: 0.91,
      fontSize: 33,
      bold: true,
    })
    const img = s.topic.image && imageURL(s.topic.image.src, assets)
    let useImage = false
    if (img && /^data:image\/(?:png|jpeg);/.test(img)) {
      const shape = s.topic.image!
      const scale = Math.min(4.2 / (shape.width ?? 220), 4.1 / (shape.height ?? 160))
      const w = scale * (shape.width ?? 220),
        h = scale * (shape.height ?? 160)
      slide.addImage({ data: img, x: 10.28 - w / 2, y: 4.4 - h / 2, w, h, altText: s.topic.title })
      useImage = true
    }
    const cols = s.bullets.length > 3 && !useImage ? 2 : 1
    const rowCount = Math.ceil(s.bullets.length / cols)
    const gap = rowCount > 3 ? 0.77 : 1.37
    const slot = cols === 1 ? (useImage ? 6.5 : 11.4) : 5.45
    for (const [j, b] of s.bullets.entries()) {
      const x = 0.9 + (j % cols) * 6.0
      const y = 2.39 + Math.floor(j / cols) * gap
      const details = brief(b)
      slide.addText(num(j + 1 + (s.part - 1) * 6), {
        ...text,
        objectName: 'ZT Number',
        x,
        y: y + 0.04,
        w: 0.62,
        h: 0.38,
        color: tint,
        fontSize: 15,
        bold: true,
      })
      slide.addText(trim(b.title, cols === 1 ? 62 : 30), {
        ...text,
        x: x + 0.66,
        y,
        w: slot - 0.69,
        h: rowCount > 3 ? 0.52 : 0.56,
        fontSize: rowCount > 3 ? 18 : 21,
        bold: true,
      })
      if (details && rowCount <= 3)
        slide.addText(trim(details, cols === 1 ? 80 : 42), {
          ...text,
          objectName: 'ZT Detail',
          x: x + 0.67,
          y: y + 0.6,
          w: slot - 0.7,
          h: 0.42,
          fontSize: 13,
          color: '687992',
        })
    }
    if (!s.bullets.length && s.notes)
      slide.addText(trim(s.notes, 500), {
        ...text,
        x: 0.9,
        y: 2.2,
        w: useImage ? 6.6 : 11.5,
        h: 4.45,
        fontSize: 19,
        valign: 'top',
        color: '41516B',
      })
    slide.addShape(presentation.ShapeType.line, {
      x: 0.9,
      y: 6.98,
      w: 11.5,
      h: 0,
      line: { color: 'E3E9F1', width: 2 },
    })
    slide.addShape(presentation.ShapeType.line, {
      x: 0.9,
      y: 6.98,
      w: (11.5 * (i + 1)) / pages.length,
      h: 0,
      line: { color: tint, width: 2 },
    })
    slide.addNotes([s.notes, s.topic.title, ...s.bullets.map((b) => b.title)].filter(Boolean).join('\n'))
  }
  return new Uint8Array(
    (await presentation.write({ outputType: 'arraybuffer', compression: true })) as ArrayBuffer,
  )
}

// Speaker text is deliberately confined to the presentation notes. Keep
// every visible line a separate editable shape, with no remote media.
export async function scriptPowerpoint(script: Script) {
  const pages = scriptSlides(script)
  if (!pages.length) throw new Error('未找到可导出的幻灯片。')
  const deck = new PptxGenJS()
  deck.layout = 'LAYOUT_WIDE'
  deck.author = '枝图'
  deck.title = script.title
  deck.subject = '演示讲稿'
  const fontFace = officeFont
  deck.theme = { headFontFace: fontFace, bodyFontFace: fontFace }
  for (const [i, page] of pages.entries()) {
    const slide = deck.addSlide()
    const ink = '162947',
      accent = '335ACC',
      muted = '63799A'
    const common = {
      fontFace,
      margin: 0,
      color: ink,
      fit: 'shrink' as const,
      valign: 'middle' as const,
      paraSpaceAfter: 0,
      paraSpaceBefore: 0,
    }
    slide.background = { color: 'F9FAFE' }
    slide.addShape(deck.ShapeType.line, { x: 0.84, y: 0.97, w: 11.65, h: 0, line: { color: 'DFE5F0', width: 1 } })
    slide.addShape(deck.ShapeType.line, {
      x: 0.84,
      y: 0.97,
      w: (11.65 * (i + 1)) / pages.length,
      h: 0,
      line: { color: accent, width: 2 },
    })
    slide.addText(trim(script.title, 48), {
      ...common,
      objectName: 'ZT Breadcrumb',
      x: 0.85,
      y: 0.38,
      w: 10,
      h: 0.39,
      bold: true,
      color: accent,
      fontSize: visualLength(script.title) > 35 ? 11 : 14,
    })
    slide.addText(num(i + 1) + '   /   ' + num(pages.length), {
      ...common,
      objectName: 'ZT Page',
      x: 10.9,
      y: 0.38,
      w: 1.56,
      h: 0.39,
      align: 'right',
      color: muted,
      fontSize: 13,
    })
    const count = page.points.length
    slide.addText(page.title, {
      ...common,
      objectName: 'ZT Title',
      x: 0.8,
      y: count ? 1.19 : 2.3,
      w: 11.72,
      h: count ? 1.21 : 2.3,
      fontSize: titleSize(page.title),
      bold: true,
    })
    const gap = Math.min(1.26, 4.44 / Math.max(count, 1))
    for (const [j, point] of page.points.entries()) {
      const y = 2.58 + (4.45 - count * gap) * 0.32 + j * gap
      slide.addText(num(j + 1), {
        ...common,
        objectName: 'ZT Number',
        x: 0.86,
        y,
        w: 0.6,
        h: 0.92,
        color: accent,
        bold: true,
        fontSize: 16,
      })
      slide.addText(point, {
        ...common,
        x: 1.51,
        y,
        w: 10.88,
        h: 0.92,
        fontSize: pointSize(point),
        color: '2C4261',
      })
    }
    if (page.notes) slide.addNotes(page.notes)
  }
  return new Uint8Array((await deck.write({ outputType: 'arraybuffer', compression: true })) as ArrayBuffer)
}
