const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { PassThrough } = require('node:stream')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { createHash } = require('node:crypto')
const { Updates, argumentsFor } = require('../../windows/app/updates.cjs')

const request = {
  requestId: 'a'.repeat(26),
  action: 'installUpdate',
  version: '2.10.4',
  digest: 'sha256:' + '1'.repeat(64),
}
test('the renderer cannot select an updater command, URL or destination', () => {
  const options = { ...request, url: 'https://example.org', target: 'system', args: ['--other'] }
  assert.deepEqual(argumentsFor(options), ['--install', request.version, request.digest])
  assert.deepEqual(argumentsFor({ ...options, action: 'checkUpdates' }), ['--check'])
  for (const invalid of [
    { requestId: 'x' },
    { action: 'run' },
    { version: '--help' },
    { version: '1.2.3-rc1' },
    { digest: 'fake' },
  ])
    assert.throws(() => argumentsFor({ ...request, ...invalid }))
})

async function harness(t, canWrite) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'zhitu-update-'))
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  const resources = path.join(base, 'resource')
  const profile = path.join(base, 'profile')
  await fs.mkdir(resources)
  const program = path.join(resources, 'zhitu-update.exe')
  await fs.writeFile(program, 'fixture')
  const digest = createHash('sha256').update('fixture').digest('hex')
  const child = new EventEmitter()
  Object.assign(child, {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    exitCode: null,
    unref() {},
    kill() {
      this.stdout.end()
    },
  })
  const state = { order: [], writes: [], started: 0 }
  child.stdin.on('data', (b) => state.writes.push(b.toString()))
  child.stdin.on('end', () => child.stdout.end())
  const updates = new Updates({
    resources,
    profile,
    digest,
    flush: async () => {
      state.order.push('flush')
      return canWrite
    },
    progress: (key, event) => state.order.push(key === request.requestId ? event.stage : 'wrong id'),
    quit: () => state.order.push('quit'),
    launch: (exe, args, options) => {
      assert.equal(exe, path.join(profile, 'Updater', 'zhitu-update.exe'))
      assert.equal(options.detached, true)
      assert.equal(options.shell, undefined)
      assert.deepEqual(args, ['--install', request.version, request.digest])
      state.started++
      process.nextTick(() => {
        child.emit('spawn')
        setImmediate(() => {
          for (const stage of ['download', 'verify', 'ready']) child.stdout.write(JSON.stringify({ stage }) + '\n')
        })
      })
      return child
    },
  })
  return { updates, state, program }
}
test('only commit and close after a successful draft flush', async (t) => {
  const { updates, state } = await harness(t, true)
  await updates.run(request)
  assert.deepEqual(state.order, ['download', 'verify', 'flush', 'quit'])
  assert.deepEqual(state.writes, ['install\n'])
})
test('failed draft flush blocks restart', async (t) => {
  const { updates, state } = await harness(t, false)
  await assert.rejects(updates.run(request), /草稿/)
  assert.deepEqual(state.order, ['download', 'verify', 'flush'])
  assert.deepEqual(state.writes, [])
})
test('cancelling and starting another task cannot approve a pending install', async (t) => {
  const { updates, state } = await harness(t, true)
  const promise = updates.run(request)
  await assert.rejects(updates.run(request), /已有更新/)
  updates.cancel('b'.repeat(26))
  assert.ok(updates.active)
  updates.cancel(request.requestId)
  await assert.rejects(promise, /取消/)
  assert.equal(state.started, 0)
  assert.deepEqual(state.writes, [])
})
test('replacing the local helper fails integrity before spawn', async (t) => {
  const { updates, state, program } = await harness(t, true)
  await fs.writeFile(program, 'not original')
  await assert.rejects(updates.run(request), /校验失败/)
  assert.equal(state.started, 0)
})
