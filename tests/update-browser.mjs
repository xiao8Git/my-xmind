// Isolated, offline checks of the distributable. Simulate the two native
// transports and the release API, never download, quit or install real software.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const dir = await mkdtemp(resolve('.cache/update-ui-'))
const file = pathToFileURL(
  resolve(process.env.ZHITU_STAGE === '1' ? '.cache/preview/枝图.html' : 'release/枝图.html'),
).href
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const next = '90.1.0'
const repository = 'https://github.com/xiao8Git/my-xmind/releases'
const release = {
  tag_name: 'v' + next,
  body: '## 本次更新\n- 改进复杂布局下的连线显示\n- 修复另存为时部分标题样式丢失的问题',
  published_at: '2026-12-20T12:00:00Z',
  draft: false,
  prerelease: false,
  assets: [
    'Zhitu-macOS-universal.zip',
    'Zhitu-Windows-x64-Setup.exe',
    'Zhitu-Windows-x64-Portable.zip',
    'Zhitu-offline.zip',
    'SHA256SUMS.txt',
  ].map((name, index) => ({
    name,
    digest: 'sha256:' + String(index + 1).repeat(64),
    state: 'uploaded',
    size: index === 4 ? 542 : 206000000,
    browser_download_url: repository + '/download/v' + next + '/' + name,
  })),
}
const executablePath =
  process.env.ZHITU_CHROME ||
  (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined)
const browser = await chromium.launch({
  headless: true,
  executablePath,
  ...(!executablePath ? { channel: 'chrome' } : {}),
  args: ['--disable-background-networking', '--no-first-run'],
})
console.log('Update UI test folder', dir)
try {
  for (const kind of ['mac', 'windows', 'portable', 'web']) {
    const page = await browser.newPage({
      locale: 'zh-CN',
      viewport: { width: kind === 'portable' ? 850 : 1180, height: kind === 'portable' ? 580 : 780 },
      offline: true,
    })
    page.setDefaultTimeout(8000)
    const errors = []
    page.on('pageerror', (err) => errors.push(String(err)))
    await page.addInitScript(
      ({ kind, version, release }) => {
        const test = (window.updateTest = { events: [], checks: 0, fail: false, release })
        const current = () => ({ kind, current: version, release: test.release })
        window.open = (url) => {
          test.link = url
        }
        if (kind === 'web') {
          window.fetch = async (url, opts) => {
            if (
              url !== 'https://api.github.com/repos/xiao8Git/my-xmind/releases/latest' ||
              opts.credentials !== 'omit'
            )
              throw Error('unknown request')
            test.checks++
            if (test.fail) throw Error('offline')
            return new Response(JSON.stringify(test.release))
          }
          return
        }
        const bridge = {
          connect(_command, _stream, progress) {
            test.progress = progress
          },
          async postMessage(value) {
            const { action, requestId } = value
            test.events.push(action)
            if (action === 'draftList') return []
            if (action === 'draftStore' && test.blockDraft) throw Error('disk')
            if (action === 'checkUpdates') {
              test.checks++
              if (test.fail) throw Error('无法连接 GitHub，请检查网络后重试。')
              return current()
            }
            if (action === 'link') test.link = value.url
            if (action === 'installUpdate') {
              test.install = value
              return new Promise((resolve, reject) => {
                test.resolve = resolve
                test.reject = reject
                const progress = test.progress || window.zhituUpdateProgress
                progress('other', { stage: 'download', percent: 98 })
                progress(requestId, { stage: 'download', percent: 43 })
              })
            }
            if (action === 'cancelUpdate' && test.install?.requestId === requestId) test.reject(Error('cancelled'))
            return null
          },
        }
        if (kind === 'mac') window.webkit = { messageHandlers: { zhitu: bridge } }
        else window.zhituWindows = bridge
      },
      { kind, version, release },
    )
    await page.goto(file)
    await page.locator('main .map-topic').first().waitFor()
    assert.equal(await page.evaluate(() => window.updateTest.checks), 0)
    const dialog = page.getByRole('dialog', { name: '软件更新' })
    const button = (name) => dialog.getByRole('button', { name, exact: true })
    const shot = async (name) => dialog.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' })
    if (kind === 'mac') {
      assert.equal(await page.evaluate(() => window.zhituNative('updates')), true)
    } else if (kind === 'windows') {
      await page.getByRole('button', { name: '帮助与快捷键' }).click()
      await page.getByText('关于枝图', { exact: true }).click()
      await page.getByRole('button', { name: '检查更新', exact: true }).click()
    } else {
      await page.getByRole('button', { name: '文件菜单' }).click()
      await page.getByText('检查更新…', { exact: true }).click()
    }
    await dialog.getByText('发现新版本', { exact: true }).waitFor()
    assert.equal(await dialog.getByText(next, { exact: true }).count(), 1)
    assert.equal(await page.evaluate(() => window.updateTest.checks), 1)
    await shot(kind)
    if (kind === 'web') {
      assert.equal(await button('一键更新').count(), 0)
      await button('下载离线版').click()
      assert.equal(await page.evaluate(() => window.updateTest.link), release.assets[3].browser_download_url)
    } else {
      await button('一键更新').click()
      await dialog.getByText('43%').waitFor()
      const actual = await page.evaluate(() => window.updateTest.install)
      const index = { mac: 0, windows: 1, portable: 2 }[kind]
      assert.equal(actual.digest, release.assets[index].digest)
      assert.equal(actual.version, next)
      assert.deepEqual(Object.keys(actual).sort(), ['action', 'digest', 'requestId', 'version'])
      await shot(kind + '-progress')
      await button('取消更新').click()
      await button('一键更新').waitFor()
      assert.equal(await page.evaluate(() => window.updateTest.events.includes('cancelUpdate')), true)
      await button('一键更新').click()
      await dialog.getByText('43%').waitFor()
      await page.evaluate(() => {
        const test = window.updateTest
        const progress = test.progress || window.zhituUpdateProgress
        progress(test.install.requestId, { stage: 'verify' })
      })
      await dialog.getByText('正在验证更新包').waitFor()
      assert.equal(await page.evaluate(() => window.zhituNative('flushUpdate')), true)
      await page.evaluate(() => window.updateTest.reject(Error('测试校验失败，已保留当前应用。')))
      await dialog.getByRole('alert').waitFor()
      await button('重新检查').click()
      await button('一键更新').waitFor()
    }
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await page.evaluate(() => {
      window.updateTest.fail = true
    })
    await page.getByRole('button', { name: '帮助与快捷键' }).click()
    await page.getByText('检查更新…', { exact: true }).click()
    await dialog.getByRole('alert').waitFor()
    await page.evaluate((version) => {
      window.updateTest.fail = false
      window.updateTest.release.tag_name = 'v' + version
    }, version)
    await button('重新检查').click()
    await dialog.getByText('已是最新版本', { exact: true }).waitFor()
    assert.equal(await button('一键更新').count(), 0)
    await shot(kind + '-latest')
    await button('完成').click()
    if (kind !== 'web') {
      assert.equal(await page.evaluate(() => window.zhituNative('flushUpdate')), false)
      await page.evaluate((release) => {
        window.updateTest.release = release
        window.updateTest.blockDraft = true
      }, release)
      await page.locator('main .map-topic').first().dispatchEvent('dblclick')
      await page.locator('.inline-edit').fill('尚未写入磁盘的编辑')
      await page.locator('.inline-edit').press('Enter')
      await page.locator('main .map-topic[aria-label="尚未写入磁盘的编辑"]').waitFor()
      assert.equal(await page.evaluate(() => window.zhituNative('updates')), true)
      await dialog.getByText('发现新版本', { exact: true }).waitFor()
      assert.equal(await page.evaluate(() => window.zhituNative('flushUpdate')), false)
      await dialog.getByText(/本机草稿未保存/).waitFor()
      assert.equal(await button('一键更新').isDisabled(), true)
      await button('稍后').click()
      assert.equal(await page.locator('main .map-topic[aria-label="尚未写入磁盘的编辑"]').count(), 1)
    }
    assert.deepEqual(errors, [])
    await page.close()
    console.log('PASS •', kind, 'manual check, release, platform action, retry and latest version')
  }
} finally {
  await browser.close()
}
