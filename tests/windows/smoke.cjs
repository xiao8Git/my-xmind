// Launch the real Windows shell against a separate user profile and copies
// of the fixtures. This harness is never copied into the shipping program.
const { app } = require('electron')
const fs = require('node:fs/promises')
const path = require('node:path')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { start, register } = require('../../windows/app/shell.cjs')
const { unzipSync, strFromU8 } = require('fflate')
const syncFS = require('node:fs')
const tmp = syncFS.mkdtempSync(path.resolve('.cache/desktop-qa-'))
const resources = path.resolve(process.argv[2] || '.cache/windows/resources')
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
app.setPath('userData', tmp)
app.setPath('sessionData', tmp)
app.disableHardwareAcceleration()
register()
setTimeout(() => {
  console.error('Desktop timed out')
  app.exit(1)
}, 150000).unref()
app.on('window-all-closed', () => {})
async function test() {
  console.log('Profile', tmp)
  const sample = path.join(tmp, '项目 开始.xmind')
  const original = await fs.readFile('tests/fixtures/official.xmind')
  await fs.writeFile(sample, original)
  const { win, command, documents, drafts } = await start({
    resources,
    initial: sample,
    visible: false,
    choose: () => ({
      open: async () => sample,
      save: async () => {
        throw Error('Unexpected save picker')
      },
    }),
  })
  const web = win.webContents
  web.on('console-message', (details) => {
    if (details.level === 'error') console.log('Renderer:', details.message.slice(0, 320))
  })
  const evaluate = (code) => web.executeJavaScript(code, true)
  async function waitFor(code) {
    for (let i = 0; i < 140; i++) {
      if (await evaluate(code)) return
      await delay(80)
    }
    throw Error(
      'Timed out ' + code + ' ' + (await evaluate("document.title+' '+document.body.innerText.slice(0,250)")),
    )
  }
  await waitFor("document.title.includes('项目 开始') && !!document.querySelector('.map-topic')")
  assert.equal(await evaluate('typeof require'), 'undefined')
  assert.equal(await evaluate('typeof process'), 'undefined')
  assert.equal(await evaluate('isSecureContext'), true)
  assert.equal(await evaluate("window.open('https://example.org')===null"), true)
  assert.equal(await evaluate("window.zhituWindows.postMessage({action:'run'}).then(()=>false,()=>true)"), true)
  assert.equal(await command('flush'), true)
  assert.equal(await command('flushUpdate'), false)
  assert.match(
    await evaluate(
      "window.zhituWindows.postMessage({action:'installUpdate',requestId:'a'.repeat(26),version:'new',digest:'x'}).then(()=>'',e=>e.message)",
    ),
    /更新版本或校验信息无效/,
  )
  console.log('PASS   Native update IPC rejects invalid versions and out-of-dialog restarts')
  assert.ok((await drafts.list()).some((v) => v.name === '项目 开始'))
  if (process.platform === 'win32') {
    // A one-second silent buffer must reach the native helper intact. It
    // rejects silence before loading the model, with a distinct error.
    const silent = await evaluate(
      "window.zhituWindows.postMessage({action:'transcribe',language:'zh',timed:true,requestId:'d'.repeat(26),pcm:new Uint8Array(64000)}).then(()=>'',e=>e.message)",
    )
    assert.match(silent, /未识别到语音/)
    console.log('PASS   Renderer, isolated preload and native speech pipe')
  }
  const initial = await fs.stat(sample)
  assert.equal(await command('save'), true)
  assert.equal((await fs.stat(sample)).mtimeMs, initial.mtimeMs)
  assert.deepEqual(await fs.readFile(sample), original)
  console.log('PASS   Real page, isolated preload, draft and byte-identical .xmind save')
  for (const [fixture, oldTitle, title, legacy] of [
    ['xmind-embed-viewer/test-1', 'Main Topic 3', 'Main Topic 4', false],
    ['legacy', '甲', '甲 · 已核对', true],
  ]) {
    const file = path.join(tmp, title + '.xmind')
    await fs.copyFile('tests/fixtures/' + fixture + '.xmind', file)
    const before = await fs.readFile(file)
    assert.equal(await command('file', await documents.read(file)), true)
    await waitFor(
      'Array.from(document.querySelectorAll(".map-topic")).some(el=>el.getAttribute("aria-label")===' +
        JSON.stringify(oldTitle) +
        ')',
    )
    assert.equal(await command('save'), true)
    assert.deepEqual(await fs.readFile(file), before)
    await evaluate(
      '(' +
        (async (from, to) => {
          const el = Array.from(document.querySelectorAll('.map-topic')).find(
            (v) => v.getAttribute('aria-label') === from,
          )
          const { x, y, width, height } = el.querySelector('.hit').getBoundingClientRect()
          el.dispatchEvent(
            new MouseEvent('dblclick', { bubbles: true, clientX: x + width / 2, clientY: y + height / 2 }),
          )
          await new Promise((r) => setTimeout(r, 100))
          const field = document.querySelector('.inline-edit')
          if (!field || field.value !== from) throw Error('Missing editor')
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, to)
          field.dispatchEvent(new Event('input', { bubbles: true }))
          await new Promise((r) => setTimeout(r, 50))
          field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }))
        }).toString() +
        ')(' +
        JSON.stringify(oldTitle) +
        ',' +
        JSON.stringify(title) +
        ')',
    )
    const has =
      'Array.from(document.querySelectorAll(".map-topic")).some(el=>el.getAttribute("aria-label")===' +
      JSON.stringify(title) +
      ')'
    await waitFor(has)
    assert.equal(await command('compare'), true)
    await waitFor("!!document.querySelector('.compare-change')")
    await evaluate("document.querySelector('.compare-dialog header button').click()")
    await delay(110)
    assert.equal(await command('save'), true)
    const bytes = await fs.readFile(file)
    const entries = unzipSync(bytes)
    const previous = unzipSync(before)
    const body = legacy ? 'content.xml' : 'content.json'
    // A rename must not flatten layout information or rewrite other topics.
    for (const [name, data] of Object.entries(previous)) {
      if (name !== body && name !== 'Thumbnails/thumbnail.png') assert.deepEqual(entries[name], data, name)
    }
    if (legacy) {
      const expected = strFromU8(previous[body]).replace(
        '<title>' + oldTitle + '</title>',
        '<title>' + title + '</title>',
      )
      assert.equal(strFromU8(entries[body]), expected)
    } else {
      const expected = JSON.parse(strFromU8(previous[body]))
      const topic = expected[0].rootTopic.children.attached.find((t) => t.title === oldTitle)
      topic.title = title
      delete topic.titleUnedited
      assert.deepEqual(JSON.parse(strFromU8(entries[body])), expected)
    }
    assert.equal(await command('file', await documents.read(file)), true)
    await waitFor(has)
    assert.equal(await command('save'), true)
    assert.deepEqual(await fs.readFile(file), bytes)
    console.log('PASS   Edit, compare, save and reopen', fixture)
  }
  const testRoom = await evaluate(
    '(' +
      (async () => {
        const request = (action) => window.zhituWindows.postMessage({ action })
        const value = await request('startRoom')
        try {
          const response = await fetch(value.local + '/api/start', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + value.secret, 'Content-Type': 'application/octet-stream' },
            body: new Uint8Array([1, 2]),
          })
          const data = await response.json()
          return !!(response.ok && data.read && data.edit)
        } finally {
          await request('stopRoom')
        }
      }).toString() +
      ')()',
  )
  assert.equal(testRoom, true)
  console.log('PASS   Collaboration server connectivity from desktop')
  assert.equal(await command('studio'), true)
  await waitFor("!!document.querySelector('.ai-studio .ai-files button')")
  assert.ok((await evaluate("document.querySelector('.ai-studio').innerText")).includes('语音转写'))
  assert.equal(await evaluate('typeof window.zhituWindows.postMessage'), 'function')
  await delay(200)
  await fs.writeFile(path.join(tmp, 'windows-editor.png'), (await web.capturePage()).toPNG())
  const done = once(win, 'closed')
  win.close()
  await done
  assert.ok((await drafts.list()).length >= 3)
  console.log('PASS   AI studio, close flush and draft history')
}
app
  .whenReady()
  .then(test)
  .then(
    () => app.exit(0),
    (error) => {
      console.error(error)
      app.exit(1)
    },
  )
