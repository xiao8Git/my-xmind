import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { agentConfig } from '../src/agent/config'
import { runTool, type AgentSource } from '../src/agent/workbook'
import { toolList, validateCall } from '../src/agent/tools'
import { readXmind } from '../src/io/xmind'
import { checkedArchive } from '../src/io/compatibility'
import { unpack, decode } from '../src/io/archive'
import { layout } from '../src/view/layout'
import { newDoc, newSheet, setStyle, type Sheet } from '../src/core/model'
import { children } from '../src/core/tree'

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const from = (bytes: Uint8Array): AgentSource => ({ bytes, revision: digest(bytes) })
const fixture = (name = 'ai-tasks') => from(new Uint8Array(readFileSync('tests/fixtures/' + name + '.xmind')))
const file = '测试.xmind',
  output = '仅限副本.xmind'
const geometry = (sheet: Sheet) => layout(sheet).nodes.map((n) => [n.x, n.y, n.w, n.h])
const content = (bytes: Uint8Array) => JSON.parse(decode(unpack(bytes)['content.json']))
function write(name: string, bytes: Uint8Array) {
  if (process.env.ZHITU_LAYOUT_FIXTURES === '1') {
    mkdirSync('.cache/fixtures', { recursive: true })
    writeFileSync('.cache/fixtures/' + name + '.xmind', bytes)
  }
}
describe('外部工具与编辑器共用 .xmind 读写和检查', () => {
  it('只读目录不公布写操作，读写均拒绝未定义参数、保留键、非法类型和过长请求', () => {
    const read = toolList(true)
    expect(read.map((t) => t.name)).toEqual(['zhitu_list', 'zhitu_read', 'zhitu_check'])
    expect(read.every((t) => t.annotations.readOnlyHint)).toBe(true)
    expect(toolList(false)).toHaveLength(6)
    for (const name of ['edit', 'convert', 'create']) expect(() => validateCall(name, {}, true)).toThrow('只读')
    for (const name of ['__proto__', 'constructor', 'toString', 'delete'])
      expect(() => validateCall(name, {}, false)).toThrow('工具')
    for (const bad of [
      {},
      { file: '\x00.xmind' },
      { file, limit: 151 },
      { file, offset: -1 },
      { file, details: 1 },
      { file, url: 'https://example.org' },
      JSON.parse('{"file":"x.xmind","__proto__":{}}'),
    ])
      expect(() => validateCall('read', bad, false)).toThrow()
    for (const markdown of ['\t', 'x'.repeat(120001)])
      expect(() => validateCall('create', { markdown }, false)).toThrow()
    expect(() =>
      validateCall(
        'edit',
        {
          file,
          revision: 'a'.repeat(64),
          edits: [{ op: 'task', target: 2, fields: { owner: '小张', progress: 101 } }],
        },
        false,
      ),
    ).toThrow('progress')
  })
  it('只读查询默认仅取标题、编号和层级，显式请求可取备注和任务。分页跨画布保持编号连续', () => {
    const source = fixture()
    const first = runTool('read', { file, limit: 2 }, source, true).data
    expect(first).toMatchObject({ total: 8, nextOffset: 2, revision: source.revision, format: 'modern' })
    expect(first.topics).toMatchObject([
      { n: 1, sheet: 1, title: '读书会筹备' },
      { n: 2, parent: 1, level: 1, title: '设计海报' },
    ])
    expect(JSON.stringify(first)).not.toMatch(/小王|仅本机|2027-04|custom|priority|provider/)
    const last = runTool('read', { file, offset: 4 }, source).data
    expect(last.topics).toMatchObject([
      { n: 5, sheet: 1 },
      { n: 6, sheet: 2 },
      { n: 7, sheet: 2 },
      { n: 8, sheet: 2 },
    ])
    expect(last.nextOffset).toBeUndefined()
    const rich = runTool('read', { file, details: true, offset: 1, limit: 1 }, source).data
    expect(rich.topics).toMatchObject([
      { n: 2, details: expect.stringMatching(/小王.*2027-04-01/), notes: expect.stringContaining('仅本机') },
    ])
    expect(runTool('check', { file }, source, true).data).toMatchObject({
      identical: true,
      revision: source.revision,
    })
  })
  it('批量编辑中的坏编号、冲突字段、重复条目或版本不一致都中止整个操作', () => {
    const source = fixture()
    const base = { file, revision: source.revision, output }
    const ok = { op: 'rename', target: 3, text: '准备场地' }
    expect(() => runTool('edit', { ...base, revision: '0'.repeat(64), edits: [ok] }, source)).toThrow('版本')
    for (const bad of [
      { op: 'task', target: 2, fields: { start: '2027-02-29' } },
      { op: 'append', target: 1, text: '- 正文', items: ['a'] },
      { op: 'task', target: 2, fields: { due: '2027-04-10', shiftDue: 2 } },
      { op: 'rename', target: 2, text: '夏', parts: ['秋'] },
      { op: 'merge', target: 2, members: [2] },
      { op: 'link', target: 2, to: 99, text: '新联系' },
      { op: 'note', target: 2, to: 3, text: '备注' },
      ok,
    ])
      expect(() => runTool('edit', { ...base, edits: [ok, bad] }, source)).toThrow()
    expect(digest(source.bytes)).toBe(source.revision)
  })
  it('只更新日期和负责人，保留自定义宽度、原始偏移时区、其他任务、附带信息和画布版式', () => {
    const source = fixture(),
      ref = { file, revision: source.revision }
    const args = { ...ref, edits: [{ op: 'task', target: 2, fields: { owner: '小晴', shiftDays: 2 } }] }
    const preview = runTool('edit', args, source)
    expect(preview.archive).toBeUndefined()
    expect(preview.data).toMatchObject({ preview: true, changes: 1, changeList: expect.stringContaining('小晴') })
    expect(preview.data.changeList).not.toMatch(/小王|仅本机|2027/)
    const saved = runTool('edit', { ...args, output }, source)
    expect(saved.data).toMatchObject({ format: 'modern', changes: 1 })
    const bytes = saved.archive!
    const original = content(source.bytes)
    const first = original[0].rootTopic.children.attached[0]
    Object.assign(first.extensions[0].content, {
      assignee: '小晴',
      startDate: '2027-04-03T08:30:00+08:00',
      dueDate: '2027-04-05T16:45:10+08:00',
    })
    expect(content(bytes)).toEqual(original)
    expect(geometry(readXmind(bytes, file).sheets[0])).toEqual(geometry(readXmind(source.bytes, file).sheets[0]))
    const old = runTool('convert', { ...ref, format: 'classic', output }, source)
    expect(old.data.warnings).toContainEqual(expect.stringContaining('排版'))
    expect(runTool('check', { file }, from(old.archive!), true).data).toMatchObject({
      format: 'classic',
      identical: true,
    })
    write('枝图任务原图', source.bytes)
    write('枝图任务更新', bytes)
    write('枝图任务旧版', old.archive!)
  })
  it('读取标题片段，按片段替换并保留颜色、字重、位置和未知属性，拒绝错配片段', () => {
    const sheet = newSheet('标题', '春季读书会', 'right')
    const root = sheet.rootTopic
    root.customWidth = 241
    root.position = { x: 711, y: -329 }
    root.attributedTitle = [
      { text: '春季', 'fo:color': '#ffce35', custom: 7 },
      { text: '读书会', 'fo:font-weight': 'bold' },
    ]
    setStyle(root, { 'fo:font-size': '22pt', 'svg:fill': '#12476f' })
    const source = from(checkedArchive(newDoc('测试', sheet), false, sheet.id).bytes)
    for (const details of [true, false])
      expect(runTool('read', { file, details }, source).data.topics).toMatchObject([{ parts: ['春季', '读书会'] }])
    const edit = (parts?: string[]) =>
      runTool(
        'edit',
        {
          file,
          revision: source.revision,
          edits: [{ op: 'rename', target: 1, text: '夏季摄影展', ...(parts ? { parts } : {}) }],
          output,
        },
        source,
      )
    expect(() => edit(['夏季摄影展'])).toThrow('parts')
    expect(edit().data.warnings).toContainEqual(expect.stringContaining('局部格式'))
    const after = readXmind(edit(['夏季', '摄影展']).archive!, file).sheets[0]
    expect(after.rootTopic.attributedTitle).toEqual([
      { text: '夏季', 'fo:color': '#ffce35', custom: 7 },
      { text: '摄影展', 'fo:font-weight': 'bold' },
    ])
    expect(after.rootTopic).toMatchObject({ position: root.position, customWidth: 241, style: root.style })
    expect(geometry(after)).toEqual(geometry(sheet))
  })
  it('从 Markdown 创建导图并校验层级，过滤模型链接。移动与排序只改独立画布', () => {
    const args = {
      markdown: '# 阳台花园\n- 罗勒\n  - [浇水](https://example.org)\n- 薄荷',
      theme: 'forest',
      structure: 'right',
    }
    const preview = runTool('create', args)
    expect(preview.archive).toBeUndefined()
    expect(preview.data.topics).toMatchObject([
      { title: '阳台花园' },
      { parent: 1, title: '罗勒' },
      { parent: 2, title: '浇水' },
      { parent: 1, title: '薄荷' },
    ])
    const modern = runTool('create', { ...args, output }).archive!
    write('枝图工具创建', modern)
    expect(JSON.stringify(content(modern))).not.toContain('example.org')
    const source = from(modern)
    const edited = runTool(
      'edit',
      {
        file,
        revision: source.revision,
        edits: [
          { op: 'order', target: 1, members: [4, 2] },
          { op: 'move', target: 3, to: 4 },
        ],
        output,
      },
      source,
    )
    const after = readXmind(edited.archive!, file)
    expect(after.sheets).toHaveLength(2)
    expect(content(edited.archive!)[0]).toEqual(content(modern)[0])
    const [a, b] = children(after.sheets[1].rootTopic)
    expect([a.title, b.title]).toEqual(['薄荷', '罗勒'])
    expect(children(a)[0].title).toBe('浇水')
    expect(children(b)).toHaveLength(0)
  })
  it('直接修改 XMind 8 副本依然为 XML，二次回存字节一致', () => {
    const source = fixture('legacy')
    const saved = runTool(
      'edit',
      { file, revision: source.revision, edits: [{ op: 'rename', target: 1, text: '项目复习' }], output },
      source,
    )
    expect(saved.data.format).toBe('classic')
    expect(unpack(saved.archive!)['content.xml']).toBeDefined()
    expect(readXmind(saved.archive!, file).sheets[0].rootTopic.title).toBe('项目复习')
    expect(runTool('check', { file }, from(saved.archive!)).data.identical).toBe(true)
  })
  it('连接配置默认只读，路径中的引号、换行和 shell 字符只能作为数据', () => {
    const input = {
      command: "/Applications/枝图's 新版.app/Contents/Helpers/zhitu-agent",
      folder: '目录 "备份" $1 \\ 新\n工作',
    }
    const read = JSON.parse(agentConfig(input, 'json')).mcpServers.zhitu
    expect(read).toEqual({ command: input.command, args: ['mcp', '--folder', input.folder, '--read-only'] })
    const codex = agentConfig(input, 'codex', true).split('\n')
    expect(codex).toHaveLength(3)
    expect(JSON.parse(codex[2].slice(7))).toEqual(['mcp', '--folder', input.folder])
    const trial = agentConfig(input, 'shell', true)
    expect(trial).toContain("图'\\''s")
    expect(trial.endsWith('--read-only')).toBe(true)
  })
})

describe('任务的新版 Xmind 适配副本', () => {
  it('用户主动选择后才补充时间戳和小数进度，保留原有时区、未知扩展、第二画布', () => {
    const source = fixture()
    const req = { file, revision: source.revision, output, format: 'modern' }
    expect(runTool('check', { file }, source).data.alternateTasks).toBe(4)
    expect(runTool('convert', req, source).archive).toEqual(source.bytes)
    const result = runTool('convert', { ...req, normalizeTasks: true }, source)
    const saved = result.archive!
    const [main, extra] = content(saved)
    const expected = content(source.bytes)
    expect(extra).toEqual(expected[1])
    const node = main.rootTopic.children.attached[0]
    const original = expected[0].rootTopic.children.attached[0]
    const info = node.extensions[0].content
    expect(info).toMatchObject({ ...original.extensions[0].content, progress: 0.35 })
    expect(new Date(info.start).getDate()).toBe(1)
    expect(new Date(info.due).getDate()).toBe(3)
    expect(node.extensions[1]).toEqual(original.extensions[1])
    expect(node.markers).toEqual(original.markers)
    expect(info.priority).toBeUndefined()
    expect(runTool('check', { file }, from(saved)).data).toMatchObject({ alternateTasks: 0, identical: true })
    expect(() => runTool('convert', { ...req, format: 'classic', normalizeTasks: true }, source)).toThrow('新版')
    const edit = runTool(
      'edit',
      {
        file,
        revision: digest(saved),
        edits: [{ op: 'task', target: 2, fields: { owner: '小秋', progress: 65, shiftDays: 2 } }],
        output,
      },
      from(saved),
    ).archive!
    const changed = content(edit)[0].rootTopic.children.attached[0]
    expect(changed.extensions[0].content).toMatchObject({
      assignee: '小秋',
      progress: 0.65,
      dueDate: '2027-04-05T16:45:10+08:00',
    })
    const before = readXmind(saved, file),
      after = readXmind(edit, file)
    expect(geometry(after.sheets[0])).toEqual(geometry(before.sheets[0]))
    const cards = layout(after.sheets[0]).nodes.filter((n) => !!n.taskInfo)
    expect(cards).toHaveLength(4)
    expect(cards[0].taskInfo).toMatchObject({ duration: '3 天', progress: 65 })
    expect(cards[0].taskInfo!.caption).toMatch(/2027年4月3日.*2027年4月5日/)
    write('枝图适配原图', saved)
    write('枝图适配编辑', edit)
    write('枝图适配回存', runTool('convert', { ...req, revision: digest(saved) }, from(saved)).archive!)
  })
})

it('原图和逐项更新的独立画布可放在同一份文档中，用相同的主题样式和本机时间', () => {
  const raw = fixture()
  const adapted = runTool(
    'convert',
    { file, output, revision: raw.revision, format: 'modern', normalizeTasks: true },
    raw,
  )
  const source = from(adapted.archive!)
  const original = readXmind(source.bytes, file)
  const expected = original.sheets[0]
  const result = runTool(
    'edit',
    {
      file,
      output,
      revision: source.revision,
      asCopy: true,
      edits: [
        { op: 'task', target: 2, fields: { owner: '小晴', progress: 65, shiftDays: 2 } },
        { op: 'task', target: 3, fields: { progress: 100 } },
      ],
    },
    source,
  )
  const bytes = result.archive!
  const after = readXmind(bytes, file)
  const [a, b] = children(after.sheets[2].rootTopic)
  expect(content(bytes).slice(0, 2)).toEqual(content(source.bytes))
  expect(a.zt?.task).toMatchObject({ owner: '小晴', start: '2027-04-03', due: '2027-04-05', progress: 65 })
  expect(b.zt?.task).toMatchObject({ owner: '小林', progress: 100 })
  expect(a.id).not.toBe(children(expected.rootTopic)[0].id)
  expect(geometry(after.sheets[2])).toEqual(geometry(expected))
  expect(checkedArchive(after, false, after.sheets[0].id).identical).toBe(true)
  if (process.env.WRITE_EXAMPLES === '1') {
    mkdirSync('release', { recursive: true })
    writeFileSync('release/AI任务更新示例.xmind', bytes)
  }
})
