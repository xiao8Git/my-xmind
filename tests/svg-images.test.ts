import { describe, expect, it } from 'vitest'
import { decode, utf8, unpack } from '../src/io/archive'
import { fromBase64, imageType, imageURL, toBase64 } from '../src/io/assets'
import { vectorPreview } from '../src/io/svg-image'
import { checkedArchive, inspectBook } from '../src/io/compatibility'
import { readXmind } from '../src/io/xmind'
import { newDoc, setTitle } from '../src/core/model'
import { layout } from '../src/view/layout'
import { drawSVG } from '../src/io/render'
import { parseXml } from '../src/io/xml'

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" onload="alert(1)">' +
  '<style>.st0{fill:#fa5402;stroke:rgb(66,80,110);stroke-width:3}</style><defs><linearGradient id="a"><stop stop-color="red"/></linearGradient></defs>' +
  '<rect class="st0" x="1" width="50" height="80"/><path id="p" fill="url(#a)" d="M30 24\n L40 58"/><use href="#p" x="2"/>' +
  '<script>alert(3)</script><a href="https://example.org/"><image href="file:///tmp/test"/></a>' +
  '<foreignObject><div>internal secret</div></foreignObject><animate attributeName="x"/>' +
  '<text x="20" y="40" style="fill:#153345;font-size:21px;font-family:system-ui">内嵌文字</text>' +
  '<rect fill="url(https://example.org/)" style="stroke:url(https://example.org/b)"/></svg>'
const raw = utf8(svg)
const path = 'resources/vector.svg'
const src = 'xmind-resource://' + path
describe('Xmind 矢量图和原始文件', () => {
  it('仅生成独立静态预览，保留路径、渐变、局部引用和安全样式', () => {
    const url = imageURL(src, { [path]: raw })!
    expect(imageType(raw)).toBe('image/svg+xml')
    expect(url).toMatch(/^data:image\/svg\+xml;base64,/)
    const value = decode(fromBase64(url.split(',')[1]))
    expect(value).not.toMatch(
      /script|alert|example\.org|file:|onload|foreignObject|internal secret|animate|<style|<a /,
    )
    expect(value).toContain('url(#a)')
    const root = parseXml(value).documentElement
    expect(root.getAttribute('width')).toBe('200')
    expect(root.getAttribute('height')).toBe('100')
    expect(root.querySelector('path')!.getAttribute('d')).toContain('L40 58')
    expect(root.querySelector('rect')!.getAttribute('fill')).toBe('#fa5402')
    expect(root.querySelector('text')!.textContent).toBe('内嵌文字')
    expect(root.querySelector('use')!.getAttribute('href')).toBe('#p')
    expect(imageURL('data:image/svg+xml;base64,' + toBase64(raw), {})).toBe(url)
  })
  it('不渲染外部实体、HTML、递归引用或损坏文件', () => {
    for (const data of [
      '<html><svg><line/></svg></html>',
      '<svg><script>alert(1)</script></svg>',
      '<svg broken>',
      '<!DOCTYPE svg [<!ENTITY t "text">]><svg><text>&t;</text></svg>',
    ])
      expect(vectorPreview(utf8(data))).toBeUndefined()
    const result = vectorPreview(utf8('<svg><rect/><g id="icon"><use href="#icon"/></g></svg>'))
    expect(decode(result!)).not.toContain('<use')
  })
  it.each([true, false])('仅修改标题后原始矢量文件逐字节一致，导出图使用预览，旧版 %s', (classic) => {
    const doc = newDoc()
    doc.assets[path] = raw
    doc.sheets[0].rootTopic.image = { src, width: 200, height: 100 }
    expect(inspectBook(doc).issueCount).toBe(0)
    const first = checkedArchive(doc, classic, doc.sheets[0].id)
    const parsed = readXmind(first.bytes, '矢量.xmind')
    setTitle(parsed.sheets[0].rootTopic, '新标签')
    const next = checkedArchive(parsed, classic, doc.sheets[0].id)
    const zip = unpack(next.bytes)
    expect([...zip[path]]).toEqual([...raw])
    if (classic) expect(decode(zip['META-INF/manifest.xml'])).toContain('image/svg+xml')
    const graphic = drawSVG(layout(parsed.sheets[0]), parsed.assets)
    expect(parseXml(graphic.xml).documentElement.namespaceURI).toBe('http://www.w3.org/2000/svg')
    expect(graphic.xml).toContain('data:image/svg+xml;base64,')
    expect(graphic.xml).not.toContain(toBase64(raw))
  })
})
