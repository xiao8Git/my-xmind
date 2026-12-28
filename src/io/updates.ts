import { version } from '../../package.json'
import { id } from '../core/model'
import { desktopApp, macApp, native, type UpdateProgress } from './bridge'

const repository = 'https://github.com/xiao8Git/my-xmind'
export const releases = repository + '/releases'
const latest = 'https://api.github.com/repos/xiao8Git/my-xmind/releases/latest'
const names = {
  mac: 'Zhitu-macOS-universal.zip',
  windows: 'Zhitu-Windows-x64-Setup.exe',
  portable: 'Zhitu-Windows-x64-Portable.zip',
  web: 'Zhitu-offline.zip',
}
export const platforms = {
  mac: 'macOS 通用版',
  windows: 'Windows 安装版',
  portable: 'Windows 免安装版',
  web: '离线网页版',
}
export type Platform = keyof typeof names
const validVersion = /^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/

export function compareVersions(a: string, b: string) {
  if (!validVersion.test(a) || !validVersion.test(b)) throw new Error('正式版版本号无效。')
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return Math.sign(left[i] - right[i])
  return 0
}

interface Asset {
  name: string
  state: string
  browser_download_url: string
  size: number
  digest: string
}
interface Release {
  tag_name: string
  draft: boolean
  prerelease: boolean
  body: string | null
  published_at: string
  assets: Asset[]
}
interface Check {
  kind: Platform
  current: string
  release: Release
  manual?: string
}

export function parseRelease(result: Check) {
  const { release: r, kind, current } = result
  if (
    current !== version ||
    !Object.hasOwn(names, kind) ||
    !r ||
    r.draft !== false ||
    r.prerelease !== false ||
    typeof r.tag_name !== 'string' ||
    !r.tag_name.startsWith('v') ||
    !Array.isArray(r.assets)
  )
    throw new Error('无法确认正式版信息，请稍后重试。')
  const next = r.tag_name.slice(1)
  const comparison = compareVersions(next, current)
  const asset = (name: string) => {
    const matches = r.assets.filter((a) => a?.name === name)
    const a = matches[0]
    const url = releases + '/download/' + r.tag_name + '/' + name
    if (
      matches.length !== 1 ||
      a.state !== 'uploaded' ||
      a.browser_download_url !== url ||
      !Number.isSafeInteger(a.size) ||
      a.size <= 0 ||
      a.size > 768 * 1024 * 1024 ||
      typeof a.digest !== 'string' ||
      !/^sha256:[0-9a-f]{64}$/.test(a.digest)
    )
      return
    return { url, digest: a.digest, size: a.size }
  }
  const file = asset(names[kind])
  const sums = asset('SHA256SUMS.txt')
  const manual =
    kind === 'web'
      ? '请先将草稿另存为 .xmind，再解压新版并打开“枝图.html”。'
      : result.manual ||
        (!file || !sums || sums.size > 16384 ? '该版本缺少可验证的更新包，请前往发布页查看。' : '')
  const download = manual && kind === 'mac' ? asset('Zhitu-macOS-universal.dmg') : file
  const date = Date.parse(r.published_at)
  const body = typeof r.body === 'string' ? r.body.slice(0, 8000) : ''
  // Release notes are plain text. No HTML, remote images or untrusted links.
  const notes = body
    .split(/(?:^|\n)\*\*(?:Windows 安装|Mac 安装)\*\*/)[0]
    .replace(/^#+\s*(?:本次更新|更新内容|更新说明)\s*$/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/^[*-]\s+/gm, '• ')
    .trim()
    .slice(0, 1500)
  return {
    next,
    comparison,
    kind,
    notes,
    manual,
    file: download,
    date: Number.isFinite(date) ? new Date(date).toLocaleDateString('zh-CN') : '',
    page: releases + '/tag/' + r.tag_name,
  }
}
export type UpdateInfo = ReturnType<typeof parseRelease>

async function checkWeb(signal: AbortSignal): Promise<Check> {
  const response = await fetch(latest, {
    cache: 'no-store',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    signal,
  }).catch(() => {
    throw new Error('无法连接 GitHub，请检查网络后重试。')
  })
  if ([403, 429].includes(response.status)) throw new Error('GitHub 暂时限制了请求，请稍后再试。')
  if (!response.ok) throw new Error('未能取得正式版信息，请稍后再试。')
  const release = await response.json().catch(() => null)
  return { current: version, kind: 'web', release }
}

async function request<T>(action: string, signal: AbortSignal, data = {}, progress?: (p: UpdateProgress) => void) {
  signal.throwIfAborted()
  const requestId = id()
  const listener = (key: string, event: UpdateProgress) => {
    if (key === requestId && !signal.aborted) progress?.(event)
  }
  const cancel = () => void native('cancelUpdate', { requestId }).catch(() => {})
  signal.addEventListener('abort', cancel, { once: true })
  if (progress) window.zhituUpdateProgress = listener
  try {
    return await native<T>(action, { requestId, ...data })
  } finally {
    signal.removeEventListener('abort', cancel)
    if (window.zhituUpdateProgress === listener) delete window.zhituUpdateProgress
  }
}

export async function checkUpdates(signal: AbortSignal) {
  const result = desktopApp ? await request<Check>('checkUpdates', signal) : await checkWeb(signal)
  if (desktopApp && (macApp ? result.kind !== 'mac' : !['windows', 'portable'].includes(result.kind)))
    throw new Error('更新包与当前平台不匹配。')
  return parseRelease(result)
}

export async function installUpdate(
  info: UpdateInfo,
  signal: AbortSignal,
  progress: (event: UpdateProgress) => void,
) {
  if (!desktopApp || info.kind === 'web' || info.manual || !info.file || compareVersions(info.next, version) <= 0)
    throw new Error('请先检查并选择适用于本机的新版本。')
  await request('installUpdate', signal, { version: info.next, digest: info.file.digest }, progress)
}
