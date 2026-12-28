import { describe, expect, it, vi, afterEach } from 'vitest'
import { version } from '../package.json'
import { checkUpdates, compareVersions, parseRelease, releases, type Platform } from '../src/io/updates'

function sample(kind: Platform, next = '90.10.3') {
  const names = [
    'Zhitu-macOS-universal.zip',
    'Zhitu-macOS-universal.dmg',
    'Zhitu-Windows-x64-Setup.exe',
    'Zhitu-Windows-x64-Portable.zip',
    'Zhitu-offline.zip',
    'SHA256SUMS.txt',
  ]
  return {
    current: version,
    kind,
    release: {
      tag_name: 'v' + next,
      draft: false,
      prerelease: false,
      published_at: '2026-12-21T17:30:00Z',
      body: '## 本次更新\n- 优化 [文字](https://example.org/) 样式\n- 更快地打开导图\n\n**Windows 安装** 更多信息',
      assets: names.map((name) => ({
        name,
        state: 'uploaded',
        size: name === 'SHA256SUMS.txt' ? 542 : 182000000,
        browser_download_url: releases + '/download/v' + next + '/' + name,
        digest: 'sha256:' + 'a'.repeat(64),
      })),
    },
  }
}
describe('正式版检查', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('按数字比较，多位版本号不会被当成较小版本', () => {
    expect(compareVersions('1.10.0', '1.9.12')).toBe(1)
    expect(compareVersions('2.0.0', '1.99.99')).toBe(1)
    expect(compareVersions('1.0.8', '1.0.22')).toBe(-1)
    expect(parseRelease(sample('mac', version)).comparison).toBe(0)
    expect(parseRelease(sample('windows', '1.0.0')).comparison).toBe(-1)
    for (const tag of ['2.0.0-alpha.1', 'v1.0.0', '2.7', '1.8.0 ', '1.01.9', '2.9.0/..', '2.000000.0'])
      expect(() => compareVersions(tag, version)).toThrow()
  })
  it('只允许正式版且当前程序与编辑器必须匹配', () => {
    const a = sample('mac')
    expect(() => parseRelease({ ...a, current: '1.0.0' })).toThrow()
    for (const change of [
      { draft: true },
      { prerelease: true },
      { tag_name: 'release-8' },
      { tag_name: 'v2.5.0-beta' },
    ])
      expect(() => parseRelease({ ...a, release: { ...a.release, ...change } })).toThrow()
  })
  it('按平台选择产物，展示纯文本更新说明，手动安装使用 DMG', () => {
    for (const [platform, file] of [
      ['mac', 'Zhitu-macOS-universal.zip'],
      ['windows', 'Zhitu-Windows-x64-Setup.exe'],
      ['portable', 'Zhitu-Windows-x64-Portable.zip'],
      ['web', 'Zhitu-offline.zip'],
    ] as const) {
      const parsed = parseRelease(sample(platform))
      expect(parsed.file?.url).toBe(releases + '/download/v90.10.3/' + file)
      expect(parsed.page).toBe(releases + '/tag/v90.10.3')
      expect(parsed.notes).toBe('• 优化 文字 样式\n• 更快地打开导图')
      expect(!!parsed.manual).toBe(platform === 'web')
    }
    expect(parseRelease({ ...sample('mac'), manual: '请手动安装' }).file?.url.endsWith('.dmg')).toBe(true)
  })
  it('来源、大小、摘要或清单不可信时仅提供手动入口', () => {
    for (const bad of [
      { state: 'new' },
      { size: -1 },
      { size: 900 * 1024 * 1024 },
      { digest: '' },
      { digest: 'sha256:abcd' },
      { browser_download_url: 'https://example.org/installer' },
    ]) {
      const v = sample('windows')
      Object.assign(v.release.assets[2], bad)
      expect(parseRelease(v).manual).toBeTruthy()
      expect(parseRelease(v).file).toBeUndefined()
    }
    const v = sample('portable')
    v.release.assets.pop()
    expect(parseRelease(v).manual).toBeTruthy()
    const duplicate = sample('mac')
    duplicate.release.assets.push(duplicate.release.assets[0])
    expect(parseRelease(duplicate).manual).toBeTruthy()
  })
  it('网页版手动检查不携带凭据或导图数据，提供限流和离线提示', async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => sample('web').release })
      .mockResolvedValueOnce({ status: 429 })
      .mockRejectedValueOnce(new Error('offline'))
    vi.stubGlobal('fetch', get)
    const signal = new AbortController().signal
    expect((await checkUpdates(signal)).kind).toBe('web')
    expect(get).toHaveBeenCalledWith('https://api.github.com/repos/xiao8Git/my-xmind/releases/latest', {
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      signal,
    })
    await expect(checkUpdates(signal)).rejects.toThrow(/限制/)
    await expect(checkUpdates(signal)).rejects.toThrow(/网络/)
  })
})
