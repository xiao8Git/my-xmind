import { parseXml } from './xml'
import { MB, utf8 } from './archive'

const svg = 'http://www.w3.org/2000/svg'
const tags = new Set(
  'svg g defs path rect circle ellipse line polyline polygon text tspan textPath use symbol linearGradient radialGradient stop clipPath mask pattern title desc'.split(
    ' ',
  ),
)
const paint = new Set(
  'color fill fill-rule fill-opacity stroke stroke-width stroke-dasharray stroke-dashoffset stroke-miterlimit stroke-linejoin stroke-linecap stroke-opacity opacity clip-path clip-rule mask text-anchor font-family font-weight font-size font-style text-decoration letter-spacing word-spacing dominant-baseline alignment-baseline baseline-shift vector-effect display visibility stop-color stop-opacity paint-order'.split(
    ' ',
  ),
)
const allowed = new Set([
  ...paint,
  ...'id transform d points pathLength offset viewBox preserveAspectRatio gradientUnits gradientTransform spreadMethod patternTransform patternContentUnits patternUnits clipPathUnits maskUnits maskContentUnits x y width height rx ry r fx fy cx cy fr x1 x2 y1 y2 dx dy rotate textLength lengthAdjust startOffset'.split(
    ' ',
  ),
])
const reference = /^#[\w:.-]+$/
const drawingCache = new WeakMap<Uint8Array, Uint8Array | null>()
const regularUrl = /^url\(\s*['"]?#[a-z0-9_.:-]+['"]?\s*\)$/i
function clean(value: string) {
  const s = value.trim().replace(/[\n\r\t]/g, ' ')
  if (!s || /[\\<>@{};\u0000-\u001f]|(?:https?|file|data|javascript):|\/\*/i.test(s)) return false
  return (
    !s.includes('(') ||
    regularUrl.test(s) ||
    /^(?:(?:matrix|translate|scale|rotate|skewX|skewY|rgb|rgba|hsl|hsla)\([\d+\-., e%/]*\)[,\s]*)+$/i.test(s)
  )
}
function declarations(raw: string) {
  const properties: Record<string, string> = {}
  for (const part of raw.split(';')) {
    const pos = part.indexOf(':')
    const key = part.slice(0, pos).trim(),
      value = part.slice(pos + 1).trim()
    if (pos > 0 && paint.has(key) && clean(value)) properties[key] = value
  }
  return properties
}
function renderVector(bytes: Uint8Array) {
  if (bytes.length > 8 * MB) return
  const head = new TextDecoder().decode(bytes.subarray(0, 4096))
  if (!/<(?:[\w-]+:)?svg(?:\s|>)/i.test(head)) return
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  // Some graphics tools still emit a standalone SVG 1.0 or 1.1 public
  // declaration. Strip this exact declaration before the XML parser runs.
  const source = parseXml(
    text.replace(
      /<!DOCTYPE\s+svg\s+PUBLIC\s+"-\/\/W3C\/\/DTD SVG 1\.[01]\/\/EN"\s+"https?:\/\/www\.w3\.org\/(?:TR\/SVG11\/DTD\/svg11|TR\/2001\/REC-SVG-20010904\/DTD\/svg10)\.dtd"\s*>/i,
      '',
    ),
  ).documentElement
  if (source.localName !== 'svg' || (source.namespaceURI && source.namespaceURI !== svg)) return
  const nodes = source.getElementsByTagName('*')
  if (nodes.length > 30000) return
  const css = new Map<string, Record<string, string>>()
  for (const style of source.getElementsByTagName('style')) {
    const rules = style.textContent ?? ''
    if (rules.length > 100000) continue
    for (const chunk of rules.split('}')) {
      const [selectors, body] = chunk.split('{')
      if (!body) continue
      const properties = declarations(body)
      for (const sel of selectors.split(',').map((s) => s.trim()))
        if (/^[.#]?[\w-]+$/.test(sel)) css.set(sel, { ...css.get(sel), ...properties })
    }
  }
  const doc = document.implementation.createDocument(svg, 'svg')
  const ids = new Map<string, Element>()
  const uses: Element[] = []
  let shapes = 0
  // Build a new self-contained drawing, keeping no original DOM nodes. Do not
  // copy scripts, events, remote fonts, URLs, animation or embedded documents.
  function walk(el: Element, out: Element, depth: number) {
    if (depth > 80) return
    const tag = el.localName
    if (tag === 'use') uses.push(out)
    if (
      ![
        'svg',
        'g',
        'defs',
        'use',
        'title',
        'desc',
        'mask',
        'pattern',
        'clipPath',
        'symbol',
        'stop',
        'linearGradient',
        'radialGradient',
      ].includes(tag)
    )
      shapes++
    for (const a of el.attributes) {
      const key = a.localName
      if (
        key === 'href' &&
        ['use', 'textPath', 'radialGradient', 'linearGradient'].includes(tag) &&
        reference.test(a.value)
      ) {
        out.setAttribute('href', a.value)
      } else if (!a.namespaceURI && allowed.has(key) && clean(a.value)) {
        if (key === 'id') {
          if (!reference.test('#' + a.value) || ids.has(a.value)) continue
          ids.set(a.value, out)
        }
        out.setAttribute(key, a.value)
      }
    }
    if (css.size) {
      const names = (el.getAttribute('class') ?? '').split(/\s+/).slice(0, 40)
      for (const key of [tag, ...names.map((k) => '.' + k), '#' + el.id]) {
        const rule = css.get(key)
        if (rule) for (const [prop, val] of Object.entries(rule)) out.setAttribute(prop, val)
      }
    }
    for (const [name, val] of Object.entries(declarations(el.getAttribute('style') ?? '')))
      out.setAttribute(name, val)
    for (const n of el.childNodes) {
      if (n.nodeType === 3 || n.nodeType === 4) {
        if (['text', 'tspan', 'textPath', 'title', 'desc'].includes(tag))
          out.append(doc.createTextNode(n.nodeValue ?? ''))
      } else if (n.nodeType === 1) {
        const child = n as Element
        if (!tags.has(child.localName) || (child.namespaceURI && child.namespaceURI !== svg)) continue
        const next = doc.createElementNS(svg, child.localName)
        out.appendChild(next)
        walk(child, next, depth + 1)
      }
    }
  }
  const root = doc.documentElement
  walk(source, root, 0)
  if (!shapes) return
  let expanded = 0
  for (const use of uses) {
    const target = ids.get((use.getAttribute('href') ?? '').slice(1))
    if (!target || target === use || target.localName === 'use' || target.getElementsByTagName('use').length) {
      use.remove()
      continue
    }
    expanded += 1 + target.getElementsByTagName('*').length
    if (expanded > 60000) return
  }
  const vb = (root.getAttribute('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number)
  const preferred = vb.length === 4 && vb[2] > 0 && vb[3] > 0 && vb.every(Number.isFinite)
  for (const [i, k] of ['width', 'height'].entries()) {
    const raw = root.getAttribute(k) ?? ''
    if (!raw || raw.endsWith('%') || parseFloat(raw) > 8192 || !(parseFloat(raw) > 0)) {
      const extent = preferred
        ? Math.max(1, Math.min(3200, vb[2 + i] * Math.min(1, 3200 / Math.max(vb[2], vb[3]))))
        : 300
      root.setAttribute(k, String(extent))
    }
  }
  return utf8(new XMLSerializer().serializeToString(root))
}
export function vectorPreview(bytes: Uint8Array) {
  if (!drawingCache.has(bytes)) {
    let result: Uint8Array | undefined
    try {
      result = renderVector(bytes)
    } catch {
      /* Unsupported drawings are retained as original resources. */
    }
    drawingCache.set(bytes, result ?? null)
  }
  return drawingCache.get(bytes) ?? undefined
}
