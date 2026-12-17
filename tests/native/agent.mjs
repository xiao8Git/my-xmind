import { spawn, spawnSync } from 'node:child_process'
import { copyFile, readFile, symlink, mkdtemp, readdir, writeFile, link, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline'
import { resolve, join } from 'node:path'
import { once } from 'node:events'
import { unzipSync, strFromU8 } from 'fflate'
import assert from 'node:assert/strict'
const binary = resolve(process.argv[2] || 'release/枝图.app/Contents/Helpers/zhitu-agent')
const root = await mkdtemp(resolve('.cache/agent-check-'))
const folder = join(root, '导图示例')
await mkdir(folder)
const source = '活动安排.xmind'
const fixture = resolve('tests/fixtures/ai-tasks.xmind')
const input = await readFile(fixture)
const hash = (data) => createHash('sha256').update(data).digest('hex')
const original = join(folder, source)
const other = join(root, '其他.xmind')
const data = (bytes) => JSON.parse(strFromU8(unzipSync(bytes)['content.json']))
await copyFile(fixture, original)
await copyFile(fixture, other)
await symlink(other, join(folder, '别名.xmind'))
await link(other, join(folder, '硬链接.xmind'))
await writeFile(join(folder, '.隐藏.xmind'), input)
await writeFile(join(folder, '无关.txt'), '不可读')
await copyFile('tests/fixtures/legacy.xmind', join(folder, '旧版.xmind'))
console.log('agent check', root)
const cli = (op, args) => {
  const child = spawnSync(binary, [op, '--folder', folder], {
    input: JSON.stringify(args),
    encoding: 'utf8',
    timeout: 30000,
  })
  if (child.status !== 0) throw Error(child.stderr || String(child.error))
  return JSON.parse(child.stdout)
}
const client = (readonly = false) => {
  const app = spawn(binary, ['mcp', '--folder', folder, ...(readonly ? ['--read-only'] : [])], {
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  app.stderr.on('data', (buf) => process.stderr.write(buf))
  const active = new Map()
  const responses = createInterface({ input: app.stdout })
  responses.on('line', (text) => {
    const message = JSON.parse(text)
    const resolve = active.get(message.id)
    assert.ok(resolve, 'response id ' + message.id)
    assert.equal(message.jsonrpc, '2.0')
    active.delete(message.id)
    resolve(message)
  })
  let id = 0
  const send = (obj) => app.stdin.write(JSON.stringify(obj) + '\n')
  const request = (method, params = {}, modern = false) =>
    new Promise((res, rej) => {
      const key = 'request-' + ++id
      const deadline = setTimeout(() => rej(Error('MCP timed out ' + method)), 20000)
      active.set(key, (value) => {
        clearTimeout(deadline)
        res(value)
      })
      if (modern)
        params = {
          ...params,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': typeof modern === 'string' ? modern : '2026-07-28',
            'io.modelcontextprotocol/clientCapabilities': {},
            'io.modelcontextprotocol/clientInfo': { name: 'zhitu-test', version: '1.0' },
          },
        }
      send({ jsonrpc: '2.0', id: key, method, params })
    })
  const call = async (name, args = {}, modern = false, error = false) => {
    const message = await request('tools/call', { name: 'zhitu_' + name, arguments: args }, modern)
    if (error) {
      assert.ok(message.error || message.result?.isError, JSON.stringify(message))
      return message
    }
    assert.ok(!message.error && !message.result.isError, JSON.stringify(message))
    const parsed = JSON.parse(message.result.content[0].text)
    assert.deepEqual(parsed, message.result.structuredContent)
    return parsed
  }
  return {
    app,
    call,
    send,
    request,
    finish: async () => {
      const closed = once(app, 'close')
      app.stdin.end()
      assert.deepEqual(await closed, [0, null])
    },
  }
}
const c = client()
try {
  const init = await c.request('initialize', {
    protocolVersion: '2025-11-25',
    clientInfo: { name: 'testing', version: '1' },
    capabilities: {},
  })
  assert.equal(init.result.protocolVersion, '2025-11-25')
  c.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
  const tools = (await c.request('tools/list')).result.tools
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'zhitu_check',
    'zhitu_convert',
    'zhitu_create',
    'zhitu_edit',
    'zhitu_list',
    'zhitu_read',
  ])
  const list = await c.call('list')
  assert.equal(list.total, 2)
  const earlier = c.call('check', { file: source })
  c.send({
    jsonrpc: '2.0',
    id: 'to-cancel',
    method: 'tools/call',
    params: { name: 'zhitu_create', arguments: { markdown: '# 模拟\n- 取消', output: '取消.xmind' } },
  })
  c.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'to-cancel' } })
  await earlier
  await c.request('ping')
  assert.ok(!(await readdir(folder)).includes('取消.xmind'))
  assert.ok(list.files.includes(source))
  assert.equal((await c.call('list', { limit: 1 })).nextOffset, 1)
  const book = await c.call('read', { file: source, limit: 2 })
  assert.equal(book.topics[1].title, '设计海报')
  assert.equal(book.revision, hash(input))
  assert.equal(book.nextOffset, 2)
  assert.doesNotMatch(JSON.stringify(book), /小王|仅本机|custom|priority-/)
  const info = await c.call('read', { file: source, details: true })
  assert.match(info.topics[1].details, /小王/)
  assert.match(info.topics[1].notes, /仅本机/)
  const ref = { file: source, revision: book.revision }
  const changes = {
    ...ref,
    edits: [
      { op: 'task', target: 2, fields: { owner: '小夏', shiftDays: 2, progress: 65 } },
      { op: 'rename', target: 3, text: '预订场地' },
    ],
  }
  const before = await readdir(folder)
  assert.equal((await c.call('edit', changes)).preview, true)
  assert.deepEqual(await readdir(folder), before)
  const saved = await c.call('edit', { ...changes, output: '新版.xmind' })
  const result = await readFile(join(folder, saved.output))
  assert.equal(saved.revision, hash(result))
  const after = data(result)
  const first = after[0].rootTopic.children.attached[0]
  assert.equal(first.extensions[0].content.dueDate, '2027-04-05T16:45:10+08:00')
  assert.equal(first.extensions[0].content.progress, 65)
  assert.equal(first.extensions[1].provider, 'example.private')
  assert.equal(after[0].rootTopic.children.attached[1].title, '预订场地')
  assert.deepEqual(data(input)[1], after[1])
  const adjusted = await c.call('convert', {
    ...ref,
    format: 'modern',
    normalizeTasks: true,
    output: '适配.xmind',
  })
  const revised = await c.call('edit', {
    ...changes,
    asCopy: true,
    file: adjusted.output,
    revision: adjusted.revision,
    output: '保留原画布.xmind',
  })
  const originalNormalized = data(await readFile(join(folder, adjusted.output)))
  const revisedSheets = data(await readFile(join(folder, revised.output)))
  assert.deepEqual(revisedSheets.slice(0, 2), originalNormalized)
  assert.equal(revisedSheets[2].rootTopic.children.attached[0].extensions[0].content.progress, 0.65)
  assert.ok((await c.call('check', { file: saved.output })).identical)
  await c.call('edit', { ...changes, output: '新版.xmind' }, false, true)
  await c.call('edit', { ...changes, output: source }, false, true)
  await c.call('edit', { ...changes, output: '已变动.xmind', revision: 'f'.repeat(64) }, false, true)
  await c.call(
    'edit',
    { ...changes, output: '忽略.xmind', edits: [...changes.edits, { op: 'rename', target: 99, text: '范围外' }] },
    false,
    true,
  )
  assert.ok(!(await readdir(folder)).includes('忽略.xmind'))
  assert.ok(input.equals(await readFile(original)))
  const old = await c.call('convert', { ...ref, format: 'classic', output: '早期.xmind' })
  assert.equal((await c.call('check', { file: old.output })).format, 'classic')
  const recovered = await c.call('convert', {
    file: old.output,
    revision: old.revision,
    format: 'modern',
    output: '来回转换.xmind',
  })
  assert.equal((await c.call('read', { file: recovered.output })).topics[1].title, '设计海报')
  const legacy = await c.call('read', { file: '旧版.xmind' })
  const modified = await c.call('edit', {
    file: '旧版.xmind',
    revision: legacy.revision,
    output: '旧版改名.xmind',
    edits: [{ op: 'rename', target: 1, text: '期末复习' }],
  })
  assert.equal(modified.format, 'classic')
  assert.equal((await c.call('read', { file: modified.output })).topics[0].title, '期末复习')
  const create = { markdown: '# 阳台花园\n- 罗勒\n  - 浇水\n- 薄荷', theme: 'forest', structure: 'right' }
  const created = await c.call('create', { ...create, output: '种植.xmind' })
  assert.equal(created.sheets[0].topics, 4)
  assert.ok((await c.call('check', { file: created.output })).identical)
  for (const file of [
    '../其他.xmind',
    other,
    '.隐藏.xmind',
    '别名.xmind',
    '硬链接.xmind',
    '无关.txt',
    'a\nb.xmind',
    'x\x00.xmind',
  ]) {
    await c.call('read', { file }, false, true)
    await c.call('create', { ...create, output: file }, false, true)
  }
  for (const output of ['../不允许.xmind', '/.xmind', 'x\\y.xmind', 'a:b.xmind', '不可写.html']) {
    await c.call('create', { ...create, output }, false, true)
  }
  await c.call('create', { ...create, structure: 'unknown' }, false, true)
  await c.call('read', { file: source, includeFiles: true }, false, true)
  assert.equal((await c.request('unknown')).error.code, -32601)
  await c.finish()
  console.log(
    'PASS • legacy discovery, 6 tools, modern and classic edits, copy protection, rejected paths and version guards',
  )
} finally {
  if (c.app.exitCode === null) c.app.kill()
}
const r = client(true)
try {
  const bad = await r.request('server/discover', {}, '2000-01-01')
  assert.equal(bad.error.code, -32022)
  const discover = await r.request('server/discover', {}, true)
  assert.equal(discover.result.resultType, 'complete')
  assert.equal((await r.request('tools/list', {}, true)).result.tools.length, 3)
  const messages = await Promise.all([
    r.call('read', { file: source }, true),
    r.call('check', { file: source }, true),
  ])
  assert.equal(messages[0].total, 8)
  assert.ok(messages[1].identical)
  await r.call('create', { markdown: '# 标题\n- 示例', output: '不可写.xmind' }, true, true)
  assert.ok(!(await readdir(folder)).includes('不可写.xmind'))
  assert.equal((await r.request('tools/list')).error.code, -32602)
  await r.finish()
  console.log('PASS • per-request MCP metadata, structured results and read-only capability restrictions')
} finally {
  if (r.app.exitCode === null) r.app.kill()
}
assert.equal(cli('check', { file: source }).revision, hash(input))
assert.equal(cli('read', { file: '种植.xmind' }).total, 4)
console.log('PASS • CLI and agent can read each other’s output')

const cliJSON = spawnSync(
  binary,
  ['read', '--folder', folder, '--read-only', '--json', JSON.stringify({ file: source, offset: 1, limit: 1 })],
  { encoding: 'utf8', timeout: 30000 },
)
assert.equal(cliJSON.status, 0, cliJSON.stderr)
assert.equal(JSON.parse(cliJSON.stdout).topics[0].title, '设计海报')
const race = async (title) => {
  const process = spawn(
    binary,
    [
      'create',
      '--folder',
      folder,
      '--json',
      JSON.stringify({ markdown: '# ' + title + '\n- 可编辑', output: '同名.xmind' }),
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )
  let out = '',
    err = ''
  process.stdout.on('data', (v) => (out += v))
  process.stderr.on('data', (v) => (err += v))
  const [code] = await once(process, 'close')
  return { code, out, err, title }
}
const results = await Promise.all([race('春天'), race('秋天')])
assert.deepEqual(results.map((result) => result.code).sort(), [0, 1])
const winner = results.find((result) => result.code === 0)
const actual = await readFile(join(folder, '同名.xmind'))
assert.equal(hash(actual), JSON.parse(winner.out).revision)
assert.equal(data(actual)[0].rootTopic.title, winner.title)
assert.match(results.find((result) => result.code === 1).err, /已存在/)
assert.ok(!(await readdir(folder)).some((f) => f.startsWith('.zhitu-')))
assert.equal(hash(await readFile(original)), hash(input))
console.log(
  'PASS • --json CLI, two concurrent clients publishing the same name, no overwritten or incomplete files',
)

const streamed = spawn(binary, ['create', '--folder', folder], { stdio: ['pipe', 'pipe', 'pipe'] })
let answer = '',
  problem = ''
streamed.stdout.on('data', (v) => (answer += v))
streamed.stderr.on('data', (v) => (problem += v))
const complete = once(streamed, 'close')
const text = JSON.stringify({
  markdown:
    '# 流式输入\n' + Array.from({ length: 240 }, (_, i) => '- ' + (i + 1) + ' ' + '编辑'.repeat(80)).join('\n'),
})
streamed.stdin.write(text.slice(0, 21))
streamed.stdin.end(text.slice(21))
assert.deepEqual(await complete, [0, null], problem)
assert.equal(JSON.parse(answer).total, 241)
console.log('PASS • Long JSON received in multiple writes produces a complete preview')
