import { editor as e, lookup } from '../core/editor'
import { type Topic, id, newDoc, type Sheet, copy } from '../core/model'
import { eraseExtension, MATH, AUDIO } from '../core/extensions'
import { layout } from '../view/layout'
import { setRoutes, type Routing } from '../view/relations'
import { drawSVG } from './render'
import { toBase64 } from './assets'
import { assetPath, fileBytes, importAsset, fromBase64 } from './assets'
import { chooseFile, download, native, macApp, desktopApp, openLink, type NativeFile } from './bridge'
import { FILE_LIMIT, utf8 } from './archive'
import { markdown, plainText, readDocument, taskCsv, writeOutline } from './text'
import { writeXmind } from './xmind'
import { verifyBook } from './compatibility'
import { thumbnail, renderFiles } from './render'
import { flush } from './library'
import { indexTree, visit } from '../core/tree'
import { wordDocument } from './docx'
import { excelWorkbook } from './xlsx'
import { powerpoint } from './pptx'
import { referencedAssets } from '../core/combine'

export const formats = {
  xmind: ['Xmind', 'xmind', '可编辑的完整工作簿'],
  classic: ['XMind 8', 'xmind', '旧版 XML 工作簿'],
  png: ['PNG', 'png', '高清位图，可选透明背景'],
  svg: ['SVG', 'svg', '矢量图，适合放大和打印'],
  pdf: ['PDF', 'pdf', '每张画布独立成页'],
  docx: ['Word', 'docx', '可编辑的分级标题、任务摘要及正文备注'],
  xlsx: ['Excel', 'xlsx', '每张画布一个工作表，含主题层级、任务、前置编号及筛选'],
  pptx: ['PowerPoint', 'pptx', '按分支分页，可编辑标题、要点和讲者备注'],
  md: ['Markdown', 'md', '含层级、待办与备注'],
  opml: ['OPML', 'opml', '大纲交换文件'],
  mm: ['FreeMind', 'mm', 'FreeMind XML'],
  txt: ['纯文本', 'txt', '用缩进表示层级'],
  csv: ['任务 CSV', 'csv', '所有画布中的任务清单'],
  json: ['JSON', 'json', '仅导图结构，不含附件'],
} as const
export type Format = keyof typeof formats
const types: Partial<Record<Format, string>> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  png: 'image/png',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  md: 'text/markdown',
  json: 'application/json',
  txt: 'text/plain',
  csv: 'text/csv',
  opml: 'application/xml',
  mm: 'application/xml',
}
export const fileAccept = '.xmind,.md,.markdown,.txt,.opml,.mm,.json,.xml,.docx,.xlsx,.pptx,.csv,.tsv'
let activeFile: { key: string; token: string; name: string } | undefined
function updateEditing() {
  if (e.get().editing) (document.activeElement as HTMLElement | null)?.blur()
}
export async function openBytes(name: string, bytes: Uint8Array, token?: string) {
  const doc = readDocument(bytes, name)
  updateEditing()
  await flush()
  e.open(doc)
  activeFile =
    token && (doc.source === 'modern' || doc.source === 'classic')
      ? { key: e.get().key, token, name: doc.name }
      : undefined
  e.notify('已打开「' + doc.name + '」' + (doc.source === 'classic' ? ' · 保留 XMind 8 格式' : ''))
}
export async function openFile(file: File) {
  if (file.size > FILE_LIMIT) throw new Error('文件大于 128 MB，请先拆分工作表。')
  await openBytes(file.name, new Uint8Array(await file.arrayBuffer()))
}
export async function openNative(f: NativeFile) {
  await openBytes(f.name, fromBase64(f.data), f.token)
}
export function openDialog() {
  if (desktopApp)
    void native<NativeFile | null>('open')
      .then((f) => f && openNative(f))
      .catch(e.error)
  else chooseFile(fileAccept, openFile)
}
export function openHref(t: Topic) {
  const url = t.href
  if (!url) return
  if (url.startsWith('xmind:#')) {
    const k = url.slice(7)
    const sheet = e.get().doc.sheets.find((s) => s.id === k || lookup(s.rootTopic).has(k))
    if (!sheet) {
      e.notify('原链接指向的主题已不存在。')
      return
    }
    e.jump(sheet.id === k ? sheet.rootTopic.id : k, sheet.id)
  } else if (/^(?:xap|xmind-resource):/i.test(url)) {
    const data = fileBytes(url, e.get().doc.assets)
    if (!data) {
      e.notify('文件中没有找到此附件。', true)
      return
    }
    const name = t.zt?.attachmentName ?? assetPath(url).split('/').at(-1) ?? '附件'
    void download(name, data).catch(e.error)
  } else openLink(url)
}
export function clearImage(t: Topic) {
  delete t.image
  if (t.zt) {
    delete t.zt.math
    delete t.zt.imagePosition
  }
  eraseExtension(t, MATH, MATH.toLowerCase())
}
export function clearAudio(t: Topic) {
  const was = t.zt?.audio?.src
  if (was && t.href === was) {
    delete t.href
    delete t.zt!.attachmentName
  }
  if (t.zt) delete t.zt.audio
  eraseExtension(t, AUDIO)
}
export function placeArtwork(node: Topic, src: string, width: number, height: number) {
  const previous = node.image
  const position = node.zt?.imagePosition
  clearImage(node)
  node.image = { ...previous, src, width, height }
  if (position && node.zt) node.zt.imagePosition = position
}
export { setRoutes }
export function applyArtwork(original: Topic, png: Uint8Array, width: number, height: number, routes?: Routing) {
  if (e.node !== original) throw new Error('选中主题已经改变。请重新打开配图工具，或把结果另存为 PNG。')
  if (!Number.isFinite(width + height) || Math.min(width, height) <= 0) throw new Error('图片尺寸无效。')
  const path = 'resources/' + id() + '.png'
  const result = e.change((sheet, doc) => {
    const node = indexTree(sheet.rootTopic).get(original.id)!.node
    placeArtwork(node, 'xap:' + path, width, height)
    if (routes) setRoutes(sheet, routes)
    doc.assets[path] = png
  })
  if (!result) throw new Error('无法插入图片。请检查当前导图是否可编辑。')
  e.select([original.id], true)
}
export async function addAsset(file: File, asImage = true) {
  if (!e.writable()) return
  const key = e.get().key,
    tid = e.node.id
  const asset = await importAsset(file, asImage)
  if (key !== e.get().key || !e.index.has(tid)) return
  e.change((s, doc) => {
    const t = indexTree(s.rootTopic).get(tid)!.node
    doc.assets[asset.path] = asset.data
    if (asImage) {
      clearImage(t)
      t.image = { src: asset.src, width: asset.width, height: asset.height }
    } else {
      t.href = asset.src
      ;(t.zt ??= {}).attachmentName = file.name
    }
  })
  e.select([tid], true)
  e.notify(asImage ? '已插入图片' : '已添加附件')
}
export function assetDialog(image: boolean) {
  if (!e.writable()) return
  chooseFile(
    image ? 'image/png,image/webp,image/jpeg,image/gif,image/bmp,image/svg+xml,image/x-icon' : '',
    (file) => addAsset(file, image),
  )
}
export interface ExportOptions {
  format: Format
  scope: 'sheet' | 'all' | 'branch'
  scale: number
  transparent: boolean
  padding: number
  expand?: boolean
  print?: boolean
  saveInPlace?: boolean
  fileName?: string
}
export async function exportFile(opts: ExportOptions) {
  updateEditing()
  const { doc, key, sid } = e.get(),
    current = e.sheet
  const fmt = opts.format
  const base = opts.fileName?.trim() || (opts.scope === 'branch' ? e.node.title : doc.name)
  const name = base + '.' + formats[fmt][1]
  const all = opts.scope === 'all'
  const branch = opts.scope === 'branch' ? e.node : undefined
  const selected: Sheet = branch
    ? {
        ...current,
        rootTopic: branch,
        relationships: current.relationships?.filter((r) => {
          const ix = lookup(branch)
          return ix.has(r.end1Id) && ix.has(r.end2Id)
        }),
      }
    : current
  let sheets = all ? doc.sheets : [selected]
  if (opts.expand) {
    sheets = copy(sheets)
    sheets.forEach((s) =>
      visit(s.rootTopic, ({ node }) => {
        delete node.branch
      }),
    )
  }
  const sheet = sheets.find((s) => s.id === sid) ?? sheets[0]
  if (opts.print) {
    if (macApp) {
      const pdf = await renderFiles('pdf', sheets, doc.assets, { ...opts, transparent: false })
      return native<boolean>('print', { name: base, data: toBase64(pdf) })
    }
    await printSheets(sheets, doc.assets, opts.padding)
    return true
  }
  let data: Uint8Array
  switch (fmt) {
    case 'xmind':
    case 'classic': {
      let output = { ...doc, sheets }
      if (!all) {
        const assets = referencedAssets(sheets, doc.assets)
        output = { ...newDoc(base, sheet), assets }
      }
      const sourceFormat = (fmt === 'classic') === (output.source === 'classic')
      const sourceSheet =
        sourceFormat && output.original
          ? (sheets.find((s) => s.id === output.metadata?.activeSheetId) ?? sheets[0])
          : sheet
      data = writeXmind(output, {
        classic: fmt === 'classic',
        thumbnail: await thumbnail(sourceSheet, output.assets),
        active: sheet.id,
      })
      if (all && sourceFormat) verifyBook(output, data)
      break
    }
    case 'pdf':
    case 'png':
    case 'svg':
      data = await renderFiles(fmt, sheets, doc.assets, opts)
      break
    case 'docx':
      data = wordDocument(sheets)
      break
    case 'xlsx':
      data = excelWorkbook(sheets)
      break
    case 'pptx':
      data = await powerpoint(sheets, doc.assets, base)
      break
    case 'md':
      data = utf8(sheets.map((s, i) => (i ? '\n<!-- zhitu-sheet:' + i + ' -->\n' : '') + markdown(s)).join(''))
      break
    case 'txt':
      data = utf8(sheets.map((s) => plainText([s.rootTopic])).join('\n\n'))
      break
    case 'opml':
    case 'mm':
      data = utf8(writeOutline(sheet, fmt === 'mm'))
      break
    case 'csv':
      data = utf8(taskCsv(doc))
      break
    case 'json':
      data = utf8(JSON.stringify(sheets, null, 2))
      break
  }
  const saving =
    opts.saveInPlace !== undefined &&
    fmt === (doc.source === 'classic' ? 'classic' : 'xmind') &&
    all &&
    !opts.expand
  const token =
    saving && opts.saveInPlace && activeFile?.key === key && activeFile.name === doc.name
      ? activeFile.token
      : undefined
  const result = await download(name, data, types[fmt], token)
  if (!result) return false
  if (saving && result.token && key === e.get().key) activeFile = { key, token: result.token, name: doc.name }
  e.notify((desktopApp ? '已保存 ' : '已开始下载 ') + result.name)
  return true
}
let writing = false
export async function save(asCopy = false) {
  if (writing) return
  writing = true
  try {
    return await exportFile({
      format: e.get().doc.source === 'classic' ? 'classic' : 'xmind',
      scope: 'all',
      scale: 1,
      transparent: false,
      padding: 36,
      saveInPlace: !asCopy,
    })
  } catch (error) {
    e.error(error)
  } finally {
    writing = false
  }
}

async function printSheets(sheets: Sheet[], assets: Record<string, Uint8Array>, padding: number) {
  document.getElementById('print-map')?.remove()
  const section = document.createElement('div')
  section.id = 'print-map'
  section.setAttribute('aria-hidden', 'true')
  document.body.append(section)
  const links: string[] = []
  const clear = () => {
    window.removeEventListener('afterprint', clear)
    section.remove()
    links.forEach((url) => URL.revokeObjectURL(url))
  }
  try {
    for (const s of sheets) {
      const image = drawSVG(layout(s), assets, { padding })
      const url = URL.createObjectURL(new Blob([image.xml], { type: 'image/svg+xml' }))
      links.push(url)
      const el = new Image()
      el.alt = s.title
      el.src = url
      section.append(el)
      await el.decode()
    }
    window.addEventListener('afterprint', clear, { once: true })
    window.print()
    setTimeout(clear, 300000)
  } catch (error) {
    clear()
    throw error
  }
}
