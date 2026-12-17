import { type Topic } from './model'
import { children } from './tree'

export interface Cue {
  seconds: number
  text: string
}
export interface VideoOutline {
  title: string
  sections: { seconds: number; title: string; points: string[] }[]
}
export const captionLimit = 120_000
const maxSeconds = 99 * 3600 + 59 * 60 + 59
const hosts = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
])
export function isVideoLink(value: string) {
  try {
    return hosts.has(new URL(value.trim()).hostname)
  } catch {
    return false
  }
}
// Never dereference a supplied URL. Only keep the ID, generating both the
// analysis URL and all chapter links ourselves without tracking parameters.
export function videoAddress(input: string) {
  if (input.length <= 4096 && !/[\u0000-\u001f\\\u007f]/.test(input)) {
    try {
      const url = new URL(input.trim())
      if (url.protocol === 'https:' && !url.port && !url.username && !url.password && hosts.has(url.hostname)) {
        const path = url.pathname.replace(/\/$/, '')
        const id = url.hostname.endsWith('youtu.be')
          ? path.slice(1)
          : path === '/watch' && url.searchParams.getAll('v').length === 1
            ? url.searchParams.get('v')
            : path.match(/^\/(?:shorts|embed|live)\/([^/]+)$/)?.[1]
        if (id && /^[\w-]{11}$/.test(id)) return 'https://www.youtube.com/watch?v=' + id
      }
    } catch {
      /* normalized below */
    }
  }
  throw new Error('请输入单个 YouTube 视频的 HTTPS 地址。支持 watch、youtu.be、Shorts、直播回放和嵌入链接。')
}
const pad = (n: number) => String(n).padStart(2, '0')
export function cueClock(total: number) {
  if (!Number.isInteger(total) || total < 0 || total > maxSeconds) throw new Error('请检查视频时间。')
  return (
    (total >= 3600 ? pad(Math.floor(total / 3600)) + ':' : '') +
    pad(Math.floor(total / 60) % 60) +
    ':' +
    pad(total % 60)
  )
}
function secondsOf(text: string) {
  const clock = text.match(/^(?:(\d{1,2}):)?(\d{1,2}):([0-5]\d)(?:[.,](\d{1,3}))?$/)
  if (!clock || Number(clock[2]) >= 60) throw new Error('字幕时间无效，请使用「时:分:秒」或「分:秒」。')
  return Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3]) + Number('0.' + (clock[4] ?? 0))
}
const segment =
  /^\s*((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\s*-->\s*((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)(?:\s+.*)?$/
const stamped =
  /^\s*[\[【(]?((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)(?:\s*(?:→|-->)\s*((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?))?(?:[\]】)]\s*|\s+)(.+)$/
const clean = (value: string) =>
  value
    .replace(/<[^>\n]{0,256}>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '＜')
    .replace(/&gt;/gi, '＞')
    .replace(/&amp;/gi, '&')
    .replace(/[\u0000-\u001f\u007f\s]+/gu, ' ')
    .trim()
export function readCues(text: string): Cue[] {
  if (text.length > captionLimit * 4) throw new Error('字幕文件过长，请分段读取。')
  const result: Cue[] = []
  let last = -1
  let total = 0
  let echo = ''
  const rolling = /^\uFEFF?WEBVTT(?:\s|$)/.test(text)
  function add(start: string, end: string | undefined, rows: string[]) {
    const time = secondsOf(start)
    if (time < last || (end && secondsOf(end) <= time)) throw new Error('字幕的起止时间或顺序有误，请检查后再试。')
    // Auto-captions often repeat the previous line at the next cue.
    const lines = rows.map(clean).filter(Boolean)
    if (rolling && lines.length > 1 && time - last <= 5 && lines[0] === echo) lines.shift()
    last = time
    if (!lines.length) return
    echo = lines[lines.length - 1]
    const body = lines.join(' ')
    total += body.length + 12
    if (total > captionLimit || result.length >= 10000)
      throw new Error('一次最多读取 1 万段、12 万字字幕，请分段导入。')
    result.push({ seconds: Math.floor(time), text: body })
  }
  const rows = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
  const blocks = rows.some((line) => segment.test(line))
  for (let i = 0; i < rows.length; i++) {
    const line = rows[i]
    if (!line.trim() || /^WEBVTT(?:\s|$)/.test(line)) continue
    if (/^(?:NOTE|REGION|STYLE)(?:\s|$)/.test(line)) {
      while (i + 1 < rows.length && rows[i + 1].trim()) i++
      continue
    }
    const time = line.match(segment)
    if (time) {
      const group: string[] = []
      while (i + 1 < rows.length && rows[i + 1].trim() && !segment.test(rows[i + 1])) {
        if (/^\s*\d+\s*$/.test(rows[i + 1]) && segment.test(rows[i + 2] ?? '')) break
        if (/^\s*[\d:.,]+\s*-->/.test(rows[i + 1])) throw new Error('有一行字幕时间无法识别。')
        group.push(rows[++i])
      }
      add(time[1], time[2], group)
    } else if (!blocks) {
      const found = line.match(stamped)
      if (found) add(found[1], found[2], [found[3]])
      else if (/^\s*[\d:.,]+\s*-->/.test(line)) throw new Error('有一行字幕时间无法识别。')
    } else if (/-->/.test(line)) throw new Error('有一行字幕时间无法识别。')
  }
  if (!result.length) throw new Error('没有读到时间点。请导入 SRT、WebVTT，或每行填写「00:12 讲解内容」。')
  return result
}
export const transcript = (cues: Cue[]) => cues.map((c) => cueClock(c.seconds) + ' ' + c.text).join('\n')
const shorten = (s: string, length: number) =>
  s.length <= length ? s : s.slice(0, length - 1).replace(/[\ud800-\udbff]$/, '') + '…'
function outlineText(value: string, limit: number) {
  return shorten(
    clean(value)
      .replace(/\[([^\]]{1,500})\]\([^\n]*?\)/g, '$1')
      .replace(/^\[([xX ])\]\s*/, '')
      .replace(/^[#>*•-]+\s*/, '')
      .trim(),
    limit,
  )
}
export function cueOutline(cues: Cue[], title: string, step = 0): VideoOutline {
  if (!cues.length) throw new Error('请先添加字幕。')
  const duration = cues.at(-1)!.seconds - cues[0].seconds
  const interval = step > 0 ? step : Math.max(15, Math.ceil(duration / 10 / 15) * 15)
  const sections: Cue[][] = []
  for (const cue of cues) {
    const last = sections.at(-1)
    if (!last || cue.seconds >= last[0].seconds + interval) sections.push([cue])
    else last.push(cue)
    if (sections.length > 100) throw new Error('章节超过 100 个，请增大分段间隔或选择自动。')
  }
  return {
    title: title.trim() || '视频笔记',
    sections: sections.map((group) => {
      const sample =
        group.length <= 8
          ? group
          : Array.from({ length: 8 }, (_, i) => group[Math.round((i * (group.length - 1)) / 7)])
      return {
        seconds: group[0].seconds,
        title: shorten(sample[0].text, 44),
        points: sample.slice(1).map((p) => p.text),
      }
    }),
  }
}
export function videoMarkdown(outline: VideoOutline) {
  const lines = ['# ' + (outlineText(outline.title, 100) || '视频笔记')]
  for (const section of outline.sections) {
    const title = outlineText(section.title, 116)
    if (!title) throw new Error('视频章节缺少有效标题。')
    lines.push('- [' + cueClock(section.seconds) + '] ' + title)
    for (const point of section.points.slice(0, 8)) {
      const item = outlineText(point, 180)
      if (item) lines.push('  - ' + item)
    }
  }
  return lines.join('\n')
}
export function linkChapters(root: Topic, address: string) {
  const url = videoAddress(address)
  root.href = url
  for (const section of children(root)) {
    const stamp = section.title.match(/^\[((?:\d{1,2}:)?\d{1,2}:\d{2})\](?:\s+|$)/)
    if (!stamp) continue
    const seconds = secondsOf(stamp[1])
    section.href = url + '&t=' + seconds + 's'
  }
}
