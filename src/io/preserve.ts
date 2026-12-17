import type { Assets } from '../core/model'
import { decode, utf8 } from './archive'

export const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)
export function sameBytes(a: Uint8Array | undefined, b: Uint8Array | undefined) {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
export function sameFiles(a: Assets, b: Assets) {
  return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => sameBytes(a[k], b[k]))
}
export function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => equal(v, b[i]))
  if (!object(a) || !object(b)) return false
  for (const k of Object.keys(a))
    if (a[k] !== undefined && (!Object.hasOwn(b, k) || !equal(a[k], b[k]))) return false
  for (const k of Object.keys(b))
    if (b[k] !== undefined && (!Object.hasOwn(a, k) || a[k] === undefined)) return false
  return true
}
type Pair = { raw: unknown; base: unknown }
const entity = (value: unknown): string | undefined => {
  if (!object(value) || typeof value.id !== 'string') return
  // Shared styles have reusable IDs. Scope them to the containing topic.
  if (
    'properties' in value ||
    !('title' in value || 'rootTopic' in value || 'range' in value || 'end1Id' in value)
  )
    return
  return value.id
}
// Materializing a workbook may add defaults, infer fields or expand style
// references. Only apply differences between two such projections to the raw
// archive. Index by topic ID so native properties follow reordered subtrees.
export function applyEdits(raw: unknown, base: unknown, next: unknown): unknown {
  const ids = new Map<string, Pair>()
  function index(input: unknown, model: unknown) {
    if (Array.isArray(model)) {
      if (Array.isArray(input)) model.forEach((v, i) => index(input[i], v))
    } else if (object(model) && object(input)) {
      const key = entity(model)
      if (key && !ids.has(key)) ids.set(key, { raw: input, base: model })
      for (const k of Object.keys(model)) if (Object.hasOwn(input, k)) index(input[k], model[k])
    }
  }
  index(raw, base)
  function patch(original: unknown, before: unknown, after: unknown): unknown {
    const id = entity(after)
    if (id && entity(before) !== id) {
      const previous = ids.get(id)
      if (previous) return patch(previous.raw, previous.base, after)
      return after
    }
    if (equal(before, after)) return original
    if (Array.isArray(after)) {
      const old = Array.isArray(before) ? before : []
      const src = Array.isArray(original) ? original : []
      const keyed = after.every((item) => !!entity(item))
      if (!keyed && (old.length !== after.length || old.length !== src.length)) return after
      return after.map((value, i) => patch(src[i], old[i], value))
    }
    if (!object(after)) return after
    if (!object(before) && !object(original)) {
      const parts = Object.entries(after).map(([k, v]) => [k, patch(undefined, undefined, v)] as const)
      return Object.fromEntries(parts.filter(([, v]) => v !== undefined))
    }
    if (!object(original)) return after
    const prior = object(before) ? before : {}
    const output = new Map(Object.entries(original))
    for (const k of new Set([...Object.keys(prior), ...Object.keys(after)])) {
      const a = Object.hasOwn(prior, k) ? prior[k] : undefined
      const b = Object.hasOwn(after, k) ? after[k] : undefined
      if (equal(a, b)) continue
      const value = patch(output.get(k), a, b)
      if (value === undefined) output.delete(k)
      else output.set(k, value)
    }
    return Object.fromEntries(output)
  }
  return patch(raw, base, next)
}

// Keep spelling, key order, whitespace and even the lexical representation
// of numbers outside edited values. The source was validated by JSON.parse.
// Existing subtrees are spliced as-is instead of being flattened to JS numbers.
function rewrite(text: string, old: unknown, updated: unknown) {
  let at = 0
  const space = () => {
    while (at < text.length && /\s/.test(text[at])) at++
  }
  function quoted() {
    const start = at++
    while (at < text.length) {
      const ch = text[at++]
      if (ch === '"') break
      if (ch === '\\') at++
    }
    return text.slice(start, at)
  }
  function skip() {
    let depth = 0
    do {
      const c = text[at]
      if (c === '"') quoted()
      else if (c === '{' || c === '[') {
        at++
        depth++
      } else if (c === '}' || c === ']') {
        at++
        depth--
      } else if (!depth) {
        while (at < text.length && !/[\s,\]}]/.test(text[at])) at++
      } else at++
    } while (at < text.length && depth > 0)
  }
  function walk(value: unknown, after: unknown): string {
    const start = at
    if (equal(value, after)) {
      skip()
      return text.slice(start, at)
    }
    const isArray = Array.isArray(value) && Array.isArray(after)
    if (!(isArray || (object(value) && object(after)))) {
      skip()
      return JSON.stringify(after)
    }
    const open = text[at++],
      end = open === '[' ? ']' : '}'
    const src = value as Record<string, unknown>,
      dest = after as Record<string, unknown>
    let result = open,
      saved = at,
      index = 0,
      entries = 0
    const seen = new Set<string>()
    const byId = isArray ? new Map((after as unknown[]).map((v, i) => [entity(v), i])) : null
    const reorder =
      isArray &&
      ((value as unknown[]).length !== (after as unknown[]).length ||
        (after as unknown[]).some((v, i) => entity(v) !== entity(src[i])))
    const items = new Map<number, string>()
    space()
    const indent = text.slice(saved, at)
    while (at < text.length && text[at] !== end) {
      const prefix = text.slice(saved, at)
      const keyStart = at
      const key = isArray ? String(index) : (JSON.parse(quoted()) as string)
      seen.add(key)
      if (!isArray) {
        space()
        at++
        space()
      }
      const keyText = text.slice(keyStart, at)
      if (reorder) {
        const id = entity(src[key])
        const target = id ? byId?.get(id) : index
        if (
          target !== undefined &&
          !items.has(target) &&
          entity(dest[target]) === id &&
          target < (after as unknown[]).length
        ) {
          items.set(target, walk(src[key], dest[target]))
        } else skip()
      } else if (Object.hasOwn(dest, key) && dest[key] !== undefined) {
        result += (entries++ ? ',' : '') + prefix + keyText + walk(src[key], dest[key])
      } else skip()
      index++
      saved = at
      space()
      if (text[at] === ',') {
        saved = ++at
        space()
      }
    }
    if (reorder) {
      result += (after as unknown[]).map((v, i) => indent + (items.get(i) ?? JSON.stringify(v))).join(',')
    } else if (!isArray) {
      for (const [k, v] of Object.entries(dest)) {
        if (seen.has(k) || v === undefined) continue
        result += (entries++ ? ',' : '') + indent + JSON.stringify(k) + ':' + JSON.stringify(v)
      }
    }
    if (text[at] !== end) throw new Error('原始 JSON 结构与索引不符。')
    return result + text.slice(saved, ++at)
  }
  space()
  return text.slice(0, at) + walk(old, updated) + text.slice(at)
}
export function updateJson(original: Uint8Array | undefined, after: unknown): Uint8Array {
  if (!original) return utf8(JSON.stringify(after))
  const text = decode(original)
  const before = JSON.parse(text)
  if (equal(before, after)) return original
  const encoded = rewrite(text, before, after)
  if (!equal(JSON.parse(encoded), after)) throw new Error('无法无损写回文档，已保留原文件。')
  if ((original[0] === 255 && original[1] === 254) || (original[0] === 254 && original[1] === 255)) {
    const output = new Uint8Array(2 + encoded.length * 2)
    output.set(original.subarray(0, 2))
    const view = new DataView(output.buffer)
    for (let i = 0; i < encoded.length; i++) view.setUint16(2 + 2 * i, encoded.charCodeAt(i), original[0] === 255)
    return output
  }
  return utf8((original[0] === 239 && original[1] === 187 && original[2] === 191 ? '\uFEFF' : '') + encoded)
}
