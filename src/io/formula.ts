import { mathjax } from '@mathjax/src/js/mathjax.js'
import { TeX } from '@mathjax/src/js/input/tex.js'
import { SVG } from '@mathjax/src/js/output/svg.js'
import { MathJaxTexFont } from '@mathjax/mathjax-tex-font/js/svg.js'
import { liteAdaptor } from '@mathjax/src/js/adaptors/liteAdaptor.js'
import { RegisterHTMLHandler } from '@mathjax/src/js/handlers/html.js'
import '@mathjax/src/js/input/tex/ams/AmsConfiguration.js'
import { parseXml } from './xml'

const adaptor = liteAdaptor()
RegisterHTMLHandler(adaptor)
function makeRenderer() {
  return mathjax.document('', {
    InputJax: new TeX({ packages: ['base', 'ams'], maxBuffer: 4096 }),
    OutputJax: new SVG({ fontCache: 'none', fontData: MathJaxTexFont }),
  })
}
let renderer: ReturnType<typeof makeRenderer> | undefined
const tags = new Set([
  'svg',
  'g',
  'path',
  'rect',
  'text',
  'line',
  'polygon',
  'polyline',
  'circle',
  'ellipse',
  'tspan',
  'title',
  'desc',
])
const attributes = new Set([
  'd',
  'stroke',
  'stroke-width',
  'stroke-dasharray',
  'stroke-linecap',
  'stroke-linejoin',
  'fill',
  'transform',
  'viewBox',
  'fontsize',
  'font-size',
  'font-family',
  'font-style',
  'font-weight',
  'text-anchor',
  'x',
  'y',
  'height',
  'width',
  'x1',
  'x2',
  'y1',
  'y2',
  'rx',
  'ry',
  'r',
  'cx',
  'cy',
  'points',
  'xmlns',
])
export function typeset(text: string) {
  const value = text.trim()
  if (!value || value.length > 2048) throw new Error('请输入 1 到 2048 个字符的 LaTeX 公式。')
  if (/\\(?:href|url|require|includegraphics|html\w*|def|newcommand|renewcommand|newenvironment)\b/i.test(value))
    throw new Error('不支持外部资源、脚本或自定义指令。')
  const engine = (renderer ??= makeRenderer())
  engine.clear()
  const item = engine.convert(value, { display: true, em: 18, ex: 9, containerWidth: 960 })
  const result = parseXml(adaptor.outerHTML(item)).documentElement
  const svg = result.getElementsByTagName('svg')[0]
  const error = svg?.querySelector('[data-mjx-error]')?.getAttribute('data-mjx-error')
  if (error) throw new Error('请检查公式语法。' + error.slice(0, 120))
  if (!svg) throw new Error('未能生成公式。')
  const [x, y, width, height] = (svg.getAttribute('viewBox') ?? '').split(/\s+/).map(Number)
  if (!(width > 0 && height > 0 && width < 250000 && height < 60000))
    throw new Error('公式为空或过长，请拆成多行或多个主题。')
  // The preview is only used as an isolated image. Keep the exported math
  // geometry self-contained even if the typesetter changes its output.
  for (const node of [svg, ...svg.getElementsByTagName('*')]) {
    if (!tags.has(node.localName)) throw new Error('该公式包含不支持的内容。')
    for (const a of [...node.attributes]) {
      if (!attributes.has(a.name) || /url\(|javascript:|data:/i.test(a.value)) node.removeAttribute(a.name)
    }
  }
  const padding = 280
  const w = Math.ceil((width + padding * 2) * 0.021),
    h = Math.ceil((height + padding * 2) * 0.021)
  svg.setAttribute('viewBox', [x - padding, y - padding, width + padding * 2, height + padding * 2].join(' '))
  svg.setAttribute('width', String(w))
  svg.setAttribute('height', String(h))
  svg.setAttribute('color', '#10213D')
  const bg = svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'rect')
  for (const [k, v] of Object.entries({
    x: x - padding,
    y: y - padding,
    width: width + 2 * padding,
    height: height + 2 * padding,
    rx: 200,
    fill: '#ffffff',
  }))
    bg.setAttribute(k, String(v))
  svg.prepend(bg)
  const xml = new XMLSerializer().serializeToString(svg)
  return { xml, w, h }
}
