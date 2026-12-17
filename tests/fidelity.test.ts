import { describe, expect, it } from 'vitest'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import JSZip from 'jszip'
import { readXmind, writeXmind } from '../src/io/xmind'
import { decode, pack, unpack, utf8 } from '../src/io/archive'
import { equal, sameBytes, updateJson } from '../src/io/preserve'
import { Editor } from '../src/core/editor'
import { newTopic, setStyle, setTitle } from '../src/core/model'
import { insert, children } from '../src/core/tree'
import { SharedBook } from '../src/live/shared'
import { serializeDraft, deserializeDraft } from '../src/io/library'
import { verifyBook } from '../src/io/compatibility'

const fixture = (path: string) => new Uint8Array(readFileSync('tests/fixtures/' + path + '.xmind'))
const official = (n = 1) => fixture('xmind-embed-viewer/test-' + n)
const xml =
  '<?xml version="1.0" encoding="UTF-8"?>\r\n<xmap-content xmlns="urn:xmind:xmap:xmlns:content:2.0" xmlns:p="urn:custom" xmlns:svg="http://www.w3.org/2000/svg" version="2.0">\r\n <sheet id="s" theme="classic"><title>总结</title><topic id="r" style-id="rootstyle" modified-by="host" structure-class="org.xmind.ui.logic.left"><title svg:width="150pt"><![CDATA[阶段 <1>]]></title><children><topics type="attached"><topic id="a" style-id="shared" timestamp="1234"><title>甲</title><p:layout v="2.03210"/><notes><plain>资料</plain></notes></topic><topic id="b" style-id="shared"><title>乙</title></topic></topics></children><extensions><extension provider="vendor"><content><p:opaque x="009.1"/></content></extension></extensions></topic></sheet><!-- saved by another editor -->\r\n</xmap-content>'
const styles =
  '<xmap-styles xmlns="urn:xmind:xmap:xmlns:style:2.0" xmlns:fo="http://www.w3.org/1999/XSL/Format" xmlns:svg="http://www.w3.org/2000/svg"><styles><style id="shared" type="topic"><topic-properties fo:font-size="17pt" svg:fill="#ff77ff"/></style><style id="rootstyle" type="topic"><topic-properties fo:font-size="20pt" line-width="4pt"/></style></styles><x-unknown /></xmap-styles>'
function legacy() {
  return pack({
    'content.xml': utf8(xml),
    'styles.xml': utf8(styles),
    'meta.xml': utf8('<meta/>'),
    'attachments/file.bin': utf8('data'),
  })
}
const before =
  '{ "storage": { "number": 100000000000000000001 }, "sheets" : [ { "id" : "s", "title":"一期", "theme":{"id":"old","mainTopic":{"styleId":"s-m","properties":{"fo:font-size":15}}}, "topicPositioning":"free", "rootTopic" : { "id":"t","title" : "旧标题", "structureClass":"org.xmind.ui.map.unbalanced", "customWidth":110.500, "position":{"x":23.3200,"y":0.000000001}, "style": { "properties": { "fo:font-size":18, "fo:font-style":null, "custom":{"display":true} } }, "children":{"attached":[{"id":"one","title":"甲","position":{"x":31.231,"y":-47.32},"style":{"properties":{"fo:font-size":13}},"custom":[1,2,3]},{"id":"two","title":"乙","branch":"folded"}],"overlay":[{"raw":true}]}, "extensions":[{"provider":"vendor","content":[{"name":"p","content":"006"}]}]} } ] }\n'
const modern = () =>
  pack({
    'content.json': utf8(before),
    'manifest.json': utf8('{ "file-entries" : { "content.json":{"size": 0 }, "plugins/data":{"lang":"zh"} } }'),
    'plugins/data': utf8('opaque'),
  })

describe('同版本打开与回存', () => {
  for (const [name, source] of [
    ['Xmind 官方 JSON 样本 1', official()],
    ['官方 JSON 样本 2', official(2)],
    ['多画布', fixture('official')],
    ['稀疏结构', modern()],
    ['旧版 XML', legacy()],
  ] as const) {
    it(name + ' 未编辑、撤销后和恢复草稿后均与原文件逐字节一致', () => {
      const doc = readXmind(source, '测试.xmind')
      const ed = new Editor(doc)
      const matching = () =>
        sameBytes(writeXmind(ed.get().doc, { active: 'switch', thumbnail: utf8('new preview') }), source)
      expect(matching()).toBe(true)
      ed.change((s) => setTitle(s.rootTopic, '编辑标题'))
      expect(matching()).toBe(false)
      ed.history()
      expect(matching()).toBe(true)
      const restored = deserializeDraft(serializeDraft(ed.get().doc))!
      expect(sameBytes(writeXmind(restored), source)).toBe(true)
    })
  }
  it('实际的官方测试图仅改指定标题，不更改主题、XML 兼容占位、画布、缩略图或分支扩展', () => {
    const source = official(),
      doc = readXmind(source, '官方示例.xmind')
    const raw = unpack(source)
    setTitle(children(doc.sheets[0].rootTopic)[2], 'Main Topic 4')
    const updated = writeXmind(doc)
    const output = unpack(updated)
    expect(Object.keys(output)).toEqual(Object.keys(raw))
    for (const [key, file] of Object.entries(raw)) {
      if (key === 'content.json')
        expect(decode(output[key])).toBe(
          decode(file).replace('"Main Topic 3","titleUnedited":true', '"Main Topic 4"'),
        )
      else expect(sameBytes(output[key], file), key).toBe(true)
    }
    verifyBook(doc, updated)
    if (process.env.WRITE_FIDELITY === '1') {
      mkdirSync('.cache/fixtures', { recursive: true })
      writeFileSync('.cache/fixtures/枝图数据交叉验证.xmind', source)
      writeFileSync('.cache/fixtures/枝图扩展回归.xmind', updated)
      writeFileSync('tests/fixtures/legacy.xmind', legacy())
    }
  })
  it('嵌套 JSON 稀疏字段保留原始数值精度、类型、顺序与空白', () => {
    const source = modern(),
      doc = readXmind(source, '排版.xmind')
    doc.sheets[0].rootTopic.title = '改了 " & <标题> 🌈'
    const file = unpack(writeXmind(doc))
    expect(decode(file['content.json'])).toBe(
      before.replace('"旧标题"', JSON.stringify(doc.sheets[0].rootTopic.title)),
    )
    expect(decode(file['manifest.json'])).toBe(decode(unpack(source)['manifest.json']))
  })
  it('原始样式和扩展跟随移动的主题，不带入补齐的样式 ID', () => {
    const source = modern(),
      doc = readXmind(source, '移动.xmind')
    const r = doc.sheets[0].rootTopic
    const [a, b] = children(r)
    r.children!.attached = [b]
    insert(b, [a])
    const after = unpack(writeXmind(doc))
    const saved = JSON.parse(decode(after['content.json'])).sheets[0].rootTopic
    expect(saved.children.attached[0].children.attached[0]).toEqual(
      JSON.parse(before).sheets[0].rootTopic.children.attached[0],
    )
    expect(saved.children.overlay).toEqual([{ raw: true }])
    expect(saved.style.properties.custom).toEqual({ display: true })
  })
  it('保留带流式数据描述符的 ZIP 目录、资源注释、时间戳、中文路径及压缩字节', async () => {
    const zip = new JSZip()
    const date = new Date('2020-02-08T02:00:04Z')
    zip.file('content.json', before).file('resources/示例.txt', '资源'.repeat(400), { date, comment: 'custom' })
    const bytes = await zip.generateAsync({
      type: 'uint8array',
      compression: 'DEFLATE',
      streamFiles: true,
      comment: 'hello world',
    })
    const doc = readXmind(bytes, '文档.xmind')
    doc.sheets[0].rootTopic.title = '修改'
    const result = writeXmind(doc)
    const again = await JSZip.loadAsync(result, { checkCRC32: true })
    expect(again.file('resources/示例.txt')?.comment).toBe('custom')
    expect(again.file('resources/示例.txt')?.date).toEqual(date)
    expect(again.files['resources/'].dir).toBe(true)
    expect(decode(result.slice(-11))).toBe('hello world')
    const block = (bytes: Uint8Array) => {
      const buf = Buffer.from(bytes)
      return buf.subarray(buf.indexOf('resources/示例.txt') - 30, buf.indexOf('PK\x01\x02'))
    }
    expect(block(result)).toEqual(block(bytes))
  })
  it('协作端不收到本机原件，来自协作端的修改仍能基于主持人的原件回存', () => {
    const source = official(),
      doc = readXmind(source, '主机.xmind')
    const a = new SharedBook(doc),
      b = new SharedBook()
    const guest = b.apply([a.snapshot()])
    expect(guest.original).toBeUndefined()
    const vector = a.vector()
    guest.sheets[0].rootTopic.title = 'remote'
    b.write(guest)
    const accepted = a.apply([b.delta(vector)])
    expect(accepted.original).toBe(doc.original)
    expect(decode(unpack(writeXmind(accepted))['content.json'])).toBe(
      decode(unpack(source)['content.json']).replace('test-1.xmind', 'remote'),
    )
  })
})
describe('旧版样式与扩展信息', () => {
  it('改一个标题只替换原始 CDATA，不改命名空间、注释、属性及样式表', () => {
    const doc = readXmind(legacy(), '经典.xmind')
    setTitle(doc.sheets[0].rootTopic, '阶段 <2> & 完成')
    const output = unpack(writeXmind(doc))
    expect(output['content.json']).toBeUndefined()
    expect(decode(output['content.xml'])).toBe(xml.replace('阶段 <1>', '阶段 <2> & 完成'))
    expect(decode(output['styles.xml'])).toBe(styles)
  })
  it('移动、插入分支和修改标签，保留主题内未识别的内容以及共享样式引用', () => {
    const doc = readXmind(legacy(), '移动.xmind')
    const r = doc.sheets[0].rootTopic
    const [a, b] = children(r)
    r.children!.attached = [b]
    a.labels = ['注意']
    insert(b, [newTopic('丙'), a])
    const bytes = writeXmind(doc)
    const raw = decode(unpack(bytes)['content.xml'])
    expect(raw).toContain('timestamp="1234"')
    expect(raw).toContain('p:layout')
    expect(raw).toContain('p:opaque')
    expect(raw.match(/style-id="shared"/g)).toHaveLength(2)
    expect(decode(unpack(bytes)['styles.xml'])).toBe(styles)
    expect(children(children(readXmind(bytes, '改后.xmind').sheets[0].rootTopic)[0]).map((t) => t.title)).toEqual([
      '丙',
      '甲',
    ])
    verifyBook(doc, bytes)
  })
  it('改单个主题的样式时，新建独立引用并保留其他主题的原样式', () => {
    const doc = readXmind(legacy(), '样式.xmind')
    setStyle(children(doc.sheets[0].rootTopic)[0], { 'svg:fill': '#001122' })
    const bytes = writeXmind(doc)
    const [a, b] = children(readXmind(bytes, '重读.xmind').sheets[0].rootTopic)
    expect(a.style?.properties['svg:fill']).toBe('#001122')
    expect(b.style?.properties['svg:fill']).toBe('#ff77ff')
    expect(b.style?.id).toBe('shared')
    expect(a.style?.id).not.toBe(b.style?.id)
    expect(decode(unpack(bytes)['styles.xml'])).toContain('x-unknown')
  })
})
it('保留原文件编码、词法精度和不常用的 JSON 键名', () => {
  expect(equal({ x: undefined }, { x: 3 })).toBe(false)
  const original = ' \n { "__proto__" : [1.200, null], "a\\"b" : {"key" : 44}, "tag":false } \n'
  const next = JSON.parse(original)
  next['a"b'].key = 5
  for (const bom of [new Uint8Array([239, 187, 191]), new Uint8Array([255, 254]), new Uint8Array([254, 255])]) {
    const body = bom.length === 3 ? utf8(original) : new Uint8Array(Buffer.from(original, 'utf16le'))
    if (bom[0] === 254) Buffer.from(body.buffer).swap16()
    const out = updateJson(new Uint8Array([...bom, ...body]), next)
    expect(sameBytes(out.subarray(0, bom.length), bom)).toBe(true)
    expect(decode(out)).toBe(original.replace('44', '5'))
  }
})

describe('保存验证覆盖坐标与样式', () => {
  for (const [what, edit] of [
    [
      '主题颜色',
      (s: import('../src/core/model').Sheet) => {
        setStyle(s.rootTopic, { 'svg:fill': '#413CF9' })
      },
    ],
    [
      '自由主题位置',
      (s: import('../src/core/model').Sheet) => {
        children(s.rootTopic)[0].position = { x: 41, y: 30 }
      },
    ],
    [
      '自定宽度',
      (s: import('../src/core/model').Sheet) => {
        s.rootTopic.customWidth = 200
      },
    ],
    [
      '画布风格',
      (s: import('../src/core/model').Sheet) => {
        s.theme!.mainTopic = { properties: { 'fo:font-size': '28pt' } }
      },
    ],
    [
      '左右分布',
      (s: import('../src/core/model').Sheet) => {
        s.rootTopic.extensions = [{ provider: 'org.xmind.ui.map.unbalanced', content: { 'right-number': 2 } }]
      },
    ],
  ] as const) {
    it('检测到' + what + '的变化时拒绝通过', () => {
      const bytes = modern(),
        doc = readXmind(bytes, '排版.xmind')
      edit(doc.sheets[0])
      expect(() => verifyBook(doc, bytes)).toThrow('停止写入')
      expect(() => verifyBook(doc, writeXmind(doc))).not.toThrow()
    })
  }
})
