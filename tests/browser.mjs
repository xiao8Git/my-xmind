// Launch a clean, headless browser for each run. Test only local app files,
// fixtures and downloads. No existing Chrome profile or external service.
import { checkPDF } from './browser-pdf.mjs'
import { chromium } from 'playwright-core'
import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { unzipSync } from 'fflate'
const dir = await mkdtemp(resolve('.cache/browser-'))
console.log('Browser output', dir)
const executablePath =
  process.env.ZHITU_CHROME ||
  (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined)
const browser = await chromium.launch({
  headless: true,
  executablePath,
  ...(!executablePath ? { channel: 'chrome' } : {}),
  args: ['--disable-background-networking', '--no-first-run'],
})
const context = await browser.newContext({
  acceptDownloads: true,
  locale: 'zh-CN',
  viewport: { width: 1340, height: 880 },
  offline: true,
})
const page = await context.newPage()
page.setDefaultTimeout(12000)
const errors = [],
  requests = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('request', (r) => {
  if (/^https?:/.test(r.url())) requests.push(new URL(r.url()).origin)
})
const one = (s) => page.locator(s).first()
const click = (s) => one(s).click()
const save = async (action, name) => {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 26000 }), action()])
  const filename = join(dir, name + '.' + download.suggestedFilename().split('.').at(-1))
  await download.saveAs(filename)
  assert.ok((await stat(filename)).size > 64)
  return filename
}
const shot = (name) => page.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' })
const open = async (file, toolbar = false) => {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    toolbar ? click('.open-doc') : page.keyboard.press('ControlOrMeta+o'),
  ])
  await chooser.setFiles(file)
  await page.waitForTimeout(400)
  await one('main .map-topic').waitFor({ state: 'visible' })
}
try {
  await page.goto(
    pathToFileURL(resolve(process.env.ZHITU_STAGE === '1' ? '.cache/preview/枝图.html' : 'release/枝图.html'))
      .href,
  )
  await one('main .map-topic').waitFor()
  const sample = resolve('tests/fixtures/official.xmind')
  await open(sample)
  const original = await save(() => page.keyboard.press('ControlOrMeta+s'), 'identical')
  assert.ok((await readFile(original)).equals(await readFile(sample)))
  console.log('PASS • Byte-identical save from file://')
  await page.keyboard.press('ControlOrMeta+Shift+i')
  await click('[data-ai-art]')
  await click('.art-tiles button[title=阅读]')
  await click('.art-colors button:nth-child(2)')
  await click('[aria-label="贴纸白边"]')
  const route = '.art-route [role=switch]'
  assert.equal(await one(route).getAttribute('aria-checked'), 'false')
  await click(route)
  await one('.art-board .ai-stage svg').waitFor()
  if (await one('.toast button').isVisible()) await click('.toast button')
  await page.waitForTimeout(260)
  await shot('sticker-map')
  await click('[data-art-map]')
  await shot('sticker')
  const art = await save(() => click('[data-save-art]'), 'icon')
  await click('[data-apply-art]')
  await one('main [data-act=image]').waitFor()
  const withIcon = await save(() => page.keyboard.press('ControlOrMeta+s'), 'map')
  const parts = unzipSync(new Uint8Array(await readFile(withIcon)))
  const content = JSON.parse(new TextDecoder().decode(parts['content.json']))
  assert.ok(Number.isFinite(content[0].relationships[0].controlPoints[0].angle))
  const resource = content[0].rootTopic.image.src.slice(4)
  assert.ok((await readFile(art)).equals(parts[resource]))
  await page.keyboard.press('ControlOrMeta+z')
  await one('main [data-act=image]').waitFor({ state: 'hidden' })
  const reverted = await save(() => page.keyboard.press('ControlOrMeta+s'), 'undo')
  assert.ok((await readFile(reverted)).equals(await readFile(sample)))
  console.log('PASS • Local sticker, transparent PNG, apply to .xmind and undo to identical original.')
  const duplicates = resolve('tests/fixtures/ai-structure.xmind')
  await open(duplicates, true)
  await page.keyboard.press('ControlOrMeta+Shift+i')
  await click('.ai-workspace nav [data-mode=merge]')
  await click('.ai-run .primary')
  await one('.ai-structure').waitFor()
  assert.equal(await page.locator('.ai-structure').count(), 2)
  await one('[aria-label="保留的主题"]').selectOption({ index: 1 })
  await page.locator('.ai-structure label input').last().click()
  await page.locator('input[aria-label="采纳第 2 项"]').click()
  await shot('structure')
  await click('.ai-tabs button:has-text("导图")')
  await one('.ai-output-graph svg').waitFor()
  await shot('structure-map')
  const independent = await save(() => click('.ai-apply button:has-text("单独存为")'), 'merged')
  const readMap = async (file) =>
    JSON.parse(new TextDecoder().decode(unzipSync(new Uint8Array(await readFile(file)))['content.json']))
  const merged = await readMap(independent)
  assert.equal(merged.length, 1)
  const branches = merged[0].rootTopic.children.attached
  assert.equal(branches.length, 5)
  assert.equal(branches[2].style.properties['svg:fill'], '#d2f7e1')
  assert.deepEqual(
    branches[2].children.attached.map((n) => n.title),
    ['现场投票', '征集提名'],
  )
  assert.equal(branches[1].href, 'xmind:#' + branches[2].id)
  await click('.ai-apply .primary')
  await one('.ai-studio').waitFor({ state: 'hidden' })
  const mergedBook = await save(() => page.keyboard.press('ControlOrMeta+s'), 'merged-book')
  assert.equal((await readMap(mergedBook)).length, 3)
  await page.keyboard.press('ControlOrMeta+z')
  const unmerge = await save(() => page.keyboard.press('ControlOrMeta+s'), 'unmerged')
  assert.ok((await readFile(unmerge)).equals(await readFile(duplicates)))
  console.log(
    'PASS • Choose merge primary, omit members, export, apply and undo to the byte-identical multi-sheet source.',
  )
  await page.keyboard.press('ControlOrMeta+Shift+i')
  await click('.ai-studio [data-clip-menu]')
  const videoUrl = 'https://youtu.be/AbCd1234_Xy?si=private'
  const canonical = 'https://www.youtube.com/watch?v=AbCd1234_Xy'
  await one('[data-clip-url]').fill(videoUrl)
  await one('[data-clip-text]').fill('00:00 准备材料\n00:03 选择花盆\n01:08 日常管理\n01:10 及时浇水')
  await one('[aria-label="视频导图标题"]').fill('阳台种植课')
  await shot('captions')
  await click('[data-clip-local]')
  await one('.ai-output-graph svg').waitFor()
  await shot('chapters')
  await click('.ai-task-switch input')
  const clipOffline = await readMap(await save(() => click('.ai-apply button:has-text("单独存为")'), 'no-links'))
  assert.equal(clipOffline[0].rootTopic.href, undefined)
  await click('.ai-task-switch input')
  await click('.ai-sheet-options input')
  const linked = await readMap(await save(() => click('.ai-apply button:has-text("单独存为")'), 'chapters'))
  assert.equal(linked[0].rootTopic.notes.plain.content.includes('及时浇水'), true)
  assert.equal(linked[0].rootTopic.href, canonical)
  assert.equal(linked[0].rootTopic.children.attached[1].href, canonical + '&t=68s')
  await one('.ai-composer textarea').fill(videoUrl)
  await click('.ai-run .primary')
  assert.equal(await one('[data-clip-url]').inputValue(), videoUrl)
  assert.ok(await one('[data-clip-analyze]').isDisabled())
  await shot('clip-link')
  await page.evaluate(() => {
    const real = window.fetch
    window.restoreFetch = () => {
      window.fetch = real
      delete window.restoreFetch
    }
    window.fetch = async (url, options) => {
      const q = JSON.parse(options.body)
      window.testBody = {
        url,
        uri: q.input[1].uri,
        request: q.input[0].text,
        store: q.store,
        key: options.headers['x-goog-api-key'],
      }
      const content = JSON.stringify({
        title: '例子',
        sections: [{ seconds: 31, title: '准备', points: ['材料', '场地'] }],
      })
      return new Response(
        JSON.stringify({
          status: 'completed',
          steps: [{ type: 'model_output', content: [{ type: 'text', text: content }] }],
        }),
      )
    }
  })
  await one('[data-clip-key]').fill('example-test-token')
  await click('[data-clip-analyze]')
  await one('.ai-output-graph svg').waitFor()
  const packet = await page.evaluate(() => {
    window.restoreFetch()
    return window.testBody
  })
  assert.equal(packet.url, 'https://generativelanguage.googleapis.com/v1beta/interactions')
  assert.equal(packet.key, 'example-test-token')
  assert.equal(packet.uri, canonical)
  assert.equal(packet.store, false)
  assert.doesNotMatch(packet.request, /阳台种植课|及时浇水|推荐书目|私有/)
  const modelMap = await readMap(await save(() => click('.ai-apply button:has-text("单独存为")'), 'remote-mock'))
  assert.equal(modelMap[0].rootTopic.children.attached[0].href, canonical + '&t=31s')
  assert.doesNotMatch(JSON.stringify(modelMap), /example-test-token|private/)
  assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage))).includes('example-test-token'))
  await click('[data-clip-menu]')
  await click('[data-clip-link]')
  assert.equal(await one('[data-clip-key]').inputValue(), '')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  console.log('PASS • Timestamped video chapters, optional links, and simulated public video API. No paid calls.')
  await page.keyboard.press('ControlOrMeta+Shift+i')
  await click('.ai-workspace nav [data-mode=map]')
  await checkPDF(page, shot)
  await page.keyboard.press('Escape')
  const taskSample = resolve('tests/fixtures/ai-tasks.xmind')
  await open(taskSample, true)
  await shot('task-cards')
  assert.equal(await page.locator('main .map-topic [data-act=task]').count(), 4)
  await click('.logo')
  await click('[role=menuitem]:has-text("Xmind 文件检查")')
  const taskCompat = '.check-task-variants [role=switch]'
  assert.equal(await one(taskCompat).getAttribute('aria-checked'), 'false')
  await click(taskCompat)
  await click('.dialog-actions .primary')
  await one('.check-result').waitFor()
  await shot('task-copy')
  const adjusted = await save(() => click('.dialog-actions .primary'), 'modern-tasks')
  const taskFields = (await readMap(adjusted))[0].rootTopic.children.attached[0].extensions[0].content
  assert.equal(taskFields.progress, 0.35)
  assert.equal(taskFields.start, Date.parse('2027-04-01T08:30:00+08:00'))
  assert.equal(taskFields.dueDate, '2027-04-03T16:45:10+08:00')
  const unchanged = await save(() => page.keyboard.press('ControlOrMeta+s'), 'unadapted')
  assert.deepEqual(await readFile(unchanged), await readFile(taskSample))
  console.log('PASS • Native task cards, opt-in normalized copy, original remains byte-identical.')
  await click('.view-tabs button:has-text("甘特图")')
  await one('.gantt-row').waitFor()
  await click('[data-update-tasks]')
  await click('.ai-run .primary')
  await one('.ai-task-update').waitFor()
  assert.equal(await page.locator('.ai-task-update').count(), 3)
  await one('.ai-task-update [aria-label="整体平移"]').fill('4')
  await click('.ai-edit-row input[aria-label="采纳第 3 项"]')
  assert.match(await one('.task-updated-dates').textContent(), /2027-04-05/)
  await shot('task-changes')
  await click('.ai-apply .primary')
  await one('.gantt').waitFor()
  const edited = await save(() => page.keyboard.press('ControlOrMeta+s'), 'updates')
  const records = (await readMap(edited))[0].rootTopic.children.attached
  assert.equal(records[0].extensions[0].content.dueDate, '2027-04-07T16:45:10+08:00')
  assert.equal(records[1].extensions[0].content.dueDate, '2027-04-08T16:45:10+08:00')
  const originals = (await readMap(taskSample))[0].rootTopic.children.attached
  assert.deepEqual(records.slice(2), originals.slice(2))
  await page.keyboard.press('ControlOrMeta+z')
  const undoneTask = await save(() => page.keyboard.press('ControlOrMeta+s'), 'undo-updates')
  assert.ok((await readFile(undoneTask)).equals(await readFile(taskSample)))
  console.log('PASS • Task batch preview, select rows, preserve exact hours & untouched fields, undo to original.')
  await open(withIcon, true)
  await click('[aria-label="演示导图"]')
  await click('[data-pitch-video]')
  assert.equal(await page.locator('[aria-label="配音内容"]').count(), 0)
  await one('[aria-label="每页时长"]').focus()
  await page.keyboard.press('Home')
  await one('.video-stage canvas').waitFor()
  await shot('browser-movie')
  const movie = await save(() => click('[data-video-save]'), 'video')
  await save(() => click('[data-video-srt]'), 'video')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.pitch').count(), 1)
  await click('[aria-label="结束演示"]')
  console.log('PASS • Browser recorded the local presentation.', movie)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.keyboard.press('ControlOrMeta+Shift+i')
  await click('[data-ai-art]')
  await one('[data-apply-art]').waitFor()
  await page.waitForTimeout(240)
  await shot('mobile-art')
  await click('[data-art-tab=service]')
  await shot('mobile-server')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  assert.deepEqual(requests, [])
  assert.deepEqual(errors, [])
  console.log('PASS • Offline mode made no network requests or page errors.')
} catch (err) {
  await shot('browser-error').catch(() => {})
  console.error('Page errors', errors)
  throw err
} finally {
  await context.close()
  await browser.close()
}
