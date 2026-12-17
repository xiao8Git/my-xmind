import { id, type Doc, type Sheet, type Assets } from './model'
import { cloneSheets, visit } from './tree'
import { assetPath } from '../io/assets'
import { MAX_PARTS, MAX_RAW } from '../io/archive'

function eachReference(value: unknown, map: (str: string) => string): void {
  if (!value || typeof value !== 'object' || value instanceof Uint8Array) return
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'string') {
      if (['title', 'label', 'name', 'author', 'content', 'attachmentName', 'owner'].includes(k)) continue
      if (!/^(xap:|xmind-resource:|file:)/i.test(v)) continue
      const next = map(v)
      if (next !== v) (value as Record<string, unknown>)[k] = next
    } else eachReference(v, map)
  }
}
export function referencedAssets(value: unknown, assets: Assets) {
  const paths = new Set<string>()
  eachReference(value, (url) => {
    paths.add(assetPath(url))
    return url
  })
  return Object.fromEntries(Object.entries(assets).filter(([key]) => paths.has(key)))
}
const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a === b || (a.length === b.length && a.every((x, i) => b[i] === x))
// Resolve only real URI fields. A topic whose title mentions a file name
// must not cause an unrelated attachment to be included in a partial export.
export function importResources(value: unknown, source: Assets, destination: Assets) {
  const aliases = new Map<string, string>()
  for (const [name, bytes] of Object.entries(source)) {
    const stored = destination[name]
    if (stored && sameBytes(stored, bytes)) continue
    let key = name
    if (stored) {
      const extension = name.match(/\.[a-zA-Z0-9]{1,18}$/)?.[0] ?? ''
      key = 'resources/' + id() + extension
      aliases.set(name, key)
    }
    destination[key] = bytes
  }
  if (aliases.size)
    eachReference(value, (url) => {
      const alias = aliases.get(assetPath(url))
      return alias ? 'xap:' + alias : url
    })
}
export function planMerge(base: Doc, sources: { sheets: Sheet[]; assets: Assets }[], asSheets = true) {
  const assets = { ...base.assets }
  const titles = new Set(base.sheets.map((s) => s.title))
  const result: Sheet[] = []
  let count = 0
  const countTree = (sheet: Sheet) =>
    visit(sheet.rootTopic, ({ depth }) => {
      if (++count > 30000 || depth > 256) throw new Error('合并后的导图过大，请减少画布数量。')
    })
  base.sheets.forEach(countTree)
  for (const source of sources) {
    const sheets = cloneSheets(source.sheets)
    const required = referencedAssets(sheets, source.assets)
    importResources(sheets, required, assets)
    for (const s of sheets) {
      countTree(s)
      let name = s.title,
        index = 2
      while (titles.has(name)) name = s.title + ' (' + index++ + ')'
      titles.add(name)
      s.title = name
      result.push(s)
    }
  }
  if (asSheets && result.length + base.sheets.length > 512) throw new Error('合并后画布数量不能超过 512。')
  if (
    Object.keys(assets).length > MAX_PARTS - 10 ||
    Object.values(assets).reduce((n, a) => n + a.length, 0) > MAX_RAW - 4 * 1024 * 1024
  )
    throw new Error('附件过多，请分批合并。')
  if (!asSheets) {
    const sheetTargets = new Map(result.map((s) => [s.id, s.rootTopic.id]))
    for (const s of result)
      visit(s.rootTopic, ({ node }) => {
        if (node.href?.startsWith('xmind:#') && sheetTargets.has(node.href.slice(7)))
          node.href = 'xmind:#' + sheetTargets.get(node.href.slice(7))
      })
  }
  return { sheets: result, assets }
}
