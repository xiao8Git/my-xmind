import { readFileSync } from 'node:fs'
import { editor } from '../src/core/editor'
import { applyArtwork } from '../src/io/files'
import { fileBytes } from '../src/io/assets'
import { readXmind, writeXmind } from '../src/io/xmind'
import { checkedArchive } from '../src/io/compatibility'
import { sameBytes } from '../src/io/preserve'
import { layout } from '../src/view/layout'
import { describe, expect, it, vi } from 'vitest'
import { stickers, stickerColors, stickerSvg, suggestion } from '../src/core/stickers'
import {
  imageEndpoint,
  requestImage,
  validatePictureServer,
  defaultPictureServer,
  safeIllustration,
  readImageResponse,
} from '../src/io/art'
import { eraseBackground } from '../src/io/photo'
import { decode } from '../src/io/archive'
import { vectorPreview } from '../src/io/svg-image'
import { parseXml } from '../src/io/xml'
import { fromBase64 } from '../src/io/assets'

describe('主题配图', () => {
  it('本地贴纸的每种配色都能安全预览', () => {
    expect(suggestion('春季读书会')).toBe(0)
    expect(stickers[suggestion('摄影展')][0]).toBe('拍摄')
    for (let i = 0; i < stickers.length; i++)
      for (let p = 0; p < stickerColors.length; p++) {
        const icon = vectorPreview(stickerSvg(i, p, p % 2 === 0))
        expect(icon).toBeDefined()
        const xml = decode(icon!)
        expect(xml).not.toMatch(/fill="[PTA]"/)
        expect(parseXml(xml).documentElement.querySelector('path')).toBeTruthy()
      }
  })
  it('模型输出须为独立静态矢量图', () => {
    const svg = (body: string) => '<svg width="128" height="128">' + body + '</svg>'
    const safe = decode(safeIllustration('代码\n' + svg('<path d="M0 0L1 1" fill="url(http://example.com)" />')))
    expect(safe).not.toContain('example.com')
    expect(safe).toContain('viewBox="0 0 128 128"')
    expect(safe).toContain('width="1024"')
    for (const text of [
      '没有图',
      svg('<script/>'),
      svg('<circle onload="1"/>'),
      svg('<use href="#a"/>'),
      svg('<circle/>'.repeat(360)),
      svg('<foreignObject/>'),
      svg('<style/>'),
      '<svg><path></svg>',
    ])
      expect(() => safeIllustration(text)).toThrow()
  })
  it('单独验证图像服务配置，禁止带凭据和重定向参数的地址', () => {
    expect(imageEndpoint('https://example.com')).toBe('https://example.com/v1/images/generations')
    expect(imageEndpoint('http://127.0.0.1:6789/v2/images/generations')).toBe(
      'http://127.0.0.1:6789/v2/images/generations',
    )
    for (const input of [
      'http://example.com',
      'file:///tmp',
      'https://u:p@example.org',
      'https://example.org/a#q',
      'https://example.org?a',
      'https://example.org/v1/chat/completions',
    ])
      expect(() => imageEndpoint(input)).toThrow()
    expect(() => validatePictureServer({ ...defaultPictureServer, key: 'a\nb' })).toThrow()
    expect(() => validatePictureServer({ ...defaultPictureServer, model: ' ' })).toThrow()
  })
  it('只发送用户确认的文字，凭据不会放入请求体', async () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(JSON.stringify({ data: [{ b64_json: png }] })))
    const server = { ...defaultPictureServer, key: 'test-only', endpoint: 'http://localhost:4000' }
    expect(await requestImage('叶片', true, server, new AbortController().signal)).toEqual(fromBase64(png))
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('http://localhost:4000/v1/images/generations')
    expect(init).toMatchObject({
      credentials: 'omit',
      redirect: 'error',
      headers: { Authorization: 'Bearer test-only' },
    })
    expect(JSON.parse(init!.body as string)).toEqual({
      prompt: '叶片',
      n: 1,
      size: '1024x1024',
      model: server.model,
      background: 'transparent',
      output_format: 'png',
    })
    await requestImage('叶片', false, server, new AbortController().signal)
    expect(JSON.parse(fetch.mock.calls[1][1]!.body as string)).not.toHaveProperty('background')
    expect(() => readImageResponse('{"data":[{"url":"https://example.org/x.jpg"}]}')).toThrow(/b64_json/)
    expect(() => readImageResponse('{"data":[{"b64_json":"YQ=="}]}')).toThrow(/PNG/)
    const ac = new AbortController()
    ac.abort()
    await expect(requestImage('主题', false, server, ac.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})
describe('本机背景取色', () => {
  const source = (lines: string[]) => ({
    width: lines[0].length,
    height: lines.length,
    data: new Uint8ClampedArray(
      [...lines.join('')].flatMap((c) =>
        c === '.'
          ? [255, 255, 255, 255]
          : c === ' '
            ? [0, 0, 0, 0]
            : c === '+'
              ? [246, 249, 249, 255]
              : [30, 60, 255, 255],
      ),
    ),
  })
  const alpha = (values: Uint8ClampedArray) =>
    [...values.filter((_, i) => i % 4 === 3)].map((a) => (a ? 'x' : '.')).join('')
  it('从边缘去白底，保留封闭区域和原图', () => {
    const a = source(['.....', '.###.', '.#.#.', '.###.', '.....'])
    expect(alpha(eraseBackground(a, 10))).toBe('......xxx..xxx..xxx......')
    expect(alpha(a.data)).toBe('x'.repeat(25))
    expect(alpha(eraseBackground(a, 1, { x: 2, y: 2 }))).toBe('xxxxxxxxxxxx.xxxxxxxxxxxx')
  })
  it('取色只作用于连通像素，不能从行尾跳到下一行开头', () => {
    expect(alpha(eraseBackground(source(['##.', '.##']), 0, { x: 2, y: 0 }))).toBe('xx.xxx')
    expect(alpha(eraseBackground(source(['..+##']), 0, { x: 0, y: 0 }))).toBe('..xxx')
    expect(alpha(eraseBackground(source(['..+##']), 4, { x: 0, y: 0 }))).toBe('...xx')
    expect(() => eraseBackground(source(['   ', ' # ', '   ']), 4)).toThrow(/透明/)
  })
})

for (const classic of [false, true])
  it('换图后保留显示位置和大小，撤销恢复全部原始字节 ' + (classic ? 'XMind 8' : 'Xmind JSON'), () => {
    const source = readXmind(new Uint8Array(readFileSync('tests/fixtures/ai-art.xmind')), '本机配图.xmind')
    const image = source.sheets[0].rootTopic.image!
    image.align = 'left'
    image.width = 186
    image.height = 111
    const bytes = writeXmind(source, { classic })
    const doc = readXmind(bytes, '配图.xmind')
    editor.open(doc, undefined, doc.sheets[0].id)
    const previous = editor.node
    const replacement = new Uint8Array(readFileSync('tests/fixtures/symbol.png'))
    const positions = () => layout(editor.sheet).nodes.map((n) => [n.x, n.y, n.w, n.h])
    const before = positions()
    applyArtwork(previous, replacement, 186, 111)
    expect(positions()).toEqual(before)
    expect(editor.node.image).toMatchObject({ align: 'left', width: 186, height: 111 })
    expect(() => applyArtwork(previous, replacement, 180, 180)).toThrow(/已经改变/)
    const data = checkedArchive(editor.get().doc, classic, editor.sheet.id).bytes
    const saved = readXmind(data, '另存.xmind')
    expect(fileBytes(saved.sheets[0].rootTopic.image!.src, saved.assets)).toEqual(replacement)
    expect(fileBytes(previous.image!.src, saved.assets)).toBeUndefined()
    expect(saved.sheets[0].rootTopic.image).toMatchObject({ align: 'left', width: 186, height: 111 })
    editor.history()
    expect(sameBytes(checkedArchive(editor.get().doc, classic, editor.sheet.id).bytes, bytes)).toBe(true)
  })
