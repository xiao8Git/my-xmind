const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { createServer } = require('node:http')
const { once } = require('node:events')
const { Documents, Drafts, atomic, readBase64, fileName } = require('../../windows/app/storage.cjs')
const { model, modelRequest, publicIP, remoteLink, Jobs } = require('../../windows/app/services.cjs')
const { transcript } = require('../../windows/app/media.cjs')
const temp = async (t) => {
  const root = await fs.mkdtemp(path.join(tmpdir(), 'zhitu-win-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  return root
}
for (const format of ['official', 'legacy']) {
  test(format + ' unchanged saves, native token and external update conflict', async (t) => {
    const dir = await temp(t),
      store = new Documents()
    const original = await fs.readFile('tests/fixtures/' + format + '.xmind')
    const file = path.join(dir, '原图 A.xmind')
    await fs.writeFile(file, original)
    const ref = await store.read(file)
    const before = await fs.stat(file)
    assert.ok(ref.token)
    assert.equal((await store.save(ref, assert.fail)).unchanged, true)
    assert.equal((await fs.stat(file)).mtimeMs, before.mtimeMs)
    assert.deepEqual(await fs.readFile(file), original)
    const changed = await fs.readFile('tests/fixtures/ai-tasks.xmind')
    const saved = await store.save({ ...ref, data: changed.toString('base64') }, assert.fail)
    assert.notEqual(saved.token, ref.token)
    assert.deepEqual(await fs.readFile(file), changed)
    await fs.writeFile(file, original)
    const copy = path.join(dir, '副本.xmind')
    const edit = { ...saved, data: changed.toString('base64') }
    await assert.rejects(
      store.save(edit, async () => file),
      /修改/,
    )
    assert.equal(await store.save(edit, async () => null), null)
    await store.save(edit, async (name, conflict) => {
      assert.equal(name, ref.name)
      assert.equal(conflict, true)
      return copy
    })
    assert.deepEqual(await fs.readFile(file), original)
    assert.deepEqual(await fs.readFile(copy), changed)
    assert.equal(await store.save({ ...edit, token: 'rogue' }, async () => null), null)
  })
}
test('reject invalid filenames, non-document handles and malformed content', async (t) => {
  const dir = await temp(t),
    docs = new Documents()
  assert.equal(fileName('CON.xmind'), '_CON.xmind')
  for (const text of ['../xmind', '..\\other', 'bad:stream', '\0', '..']) assert.throws(() => fileName(text))
  for (const text of ['?', 'AAAAAB!B', 'ZZ==AAAA', '===+', '']) assert.throws(() => readBase64(text, 12))
  await assert.rejects(docs.read(path.join(dir, 'unsafe.exe')))
  const file = path.join(dir, '数据.md')
  await fs.writeFile(file, '# 测试')
  assert.equal((await docs.read(file)).token, undefined)
  await assert.rejects(docs.save({ name: 'a.xmind', data: 'QQ==' }, async () => path.join(dir, 'b.exe')))
})
test('a concurrent exclusive create cannot replace the winner, aborted writes do not publish', async (t) => {
  const dir = await temp(t),
    file = path.join(dir, '同名.xmind')
  const writes = await Promise.allSettled([1, 2].map((n) => atomic(file, String(n), undefined, true)))
  assert.equal(writes.filter((x) => x.status === 'fulfilled').length, 1)
  await assert.rejects(atomic(path.join(dir, '取消.xmind'), 'xyz', undefined, true, AbortSignal.abort()))
  assert.deepEqual(await fs.readdir(dir), ['同名.xmind'])
})
test('recover draft index without losing valid entries if a record is damaged', async (t) => {
  const dir = await temp(t),
    drafts = new Drafts(dir)
  const key = 'a'.repeat(26),
    info = { key, name: '读书会', count: 5, modified: 12 }
  assert.deepEqual(await drafts.list(), [])
  await drafts.store(info, '{"title":"甲"}')
  await drafts.store(info, '{"title":"乙"}')
  await fs.writeFile(path.join(dir, 'Drafts', 'b'.repeat(26) + '.draft'), 'not-json')
  assert.deepEqual(await drafts.list(), [info])
  assert.equal(await drafts.load(key), '{"title":"乙"}')
  await assert.rejects(drafts.load('../whatever'))
  await assert.rejects(drafts.remove('.'))
  await drafts.remove(key)
  assert.deepEqual(await drafts.list(), [])
})
test('model endpoint, website address and key checks', () => {
  for (const url of [
    'http://domain.test/models',
    'file:///models',
    'https://user:pwd@invalid.com/models',
    'https://domain.test/models?key=x',
    'https://domain.test/private',
  ]) {
    assert.throws(() => modelRequest({ action: 'models', url }))
  }
  assert.throws(() => modelRequest({ action: 'models', url: 'http://localhost/models', key: 'bad\rvalue' }))
  for (const ip of [
    '10.0.0.1',
    '127.0.0.1',
    '192.168.1.1',
    '172.16.0.1',
    '169.254.169.254',
    '0.0.0.0',
    '224.0.0.1',
  ])
    assert.equal(publicIP(ip), false)
  assert.equal(publicIP('8.8.8.8'), true)
  assert.throws(() => remoteLink('file:///C:/a.exe'))
  assert.throws(() => remoteLink('custom:run'))
  assert.equal(remoteLink('https://example.org'), 'https://example.org/')
})
test('local model stream, redirect refusal and per-request cancellation', async (t) => {
  let targetRead = false
  const http = createServer((req, res) => {
    if (req.url === '/api/tags') {
      res.writeHead(302, { Location: '/destination' })
      res.end()
      return
    }
    if (req.url === '/destination') targetRead = true
    if (req.url === '/models') return
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write('data: 测试\n\n')
    res.end('data: [DONE]\n\n')
  }).listen(0, '127.0.0.1')
  t.after(() => {
    http.closeAllConnections()
    http.close()
  })
  await once(http, 'listening')
  const url = 'http://127.0.0.1:' + http.address().port
  const jobs = new Jobs(),
    key = 'd'.repeat(26)
  let text = ''
  const result = await jobs.run(key, (signal) =>
    model(
      { action: 'model', body: '{}', stream: true, url: url + '/v1/chat/completions' },
      signal,
      (c) => (text += c),
    ),
  )
  assert.equal(result, text)
  assert.match(text, /测试/)
  await assert.rejects(jobs.run(key, (signal) => model({ action: 'models', url: url + '/api/tags' }, signal)))
  assert.equal(targetRead, false)
  const done = jobs.run(key, (signal) => model({ action: 'models', url: url + '/models' }, signal))
  jobs.cancel(key)
  await assert.rejects(done)
})
test('captions keep centisecond timing across a minute boundary', () => {
  const result = transcript('5900\t6102\t 你好\r\n6102\t6102\t 启程', true)
  assert.equal(result.text, '[00:59.00 → 01:01.02] 你好\n[01:01.02 → 01:01.03] 启程')
})
