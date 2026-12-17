import { type Sheet } from './model'
import { slidesFor } from './pitch'
import { wrapPoint, type ScriptPage } from './manuscript'

export type VideoSlide = ScriptPage & { path: string; tint: string; image?: string }
export type VideoSource = { title: string; slides: VideoSlide[] }
export type Narration = 'silent' | 'points' | 'notes'
export type VideoTheme = 'light' | 'dark' | 'paper'
export type Transition = 'fade' | 'wipe' | 'cut'
export type PageTime = { start: number; end: number; speechEnd: number }
export type VideoResult = { name: string; times: PageTime[] }
export type PageEdit = { seconds?: number; text?: string }
export type VideoOptions = {
  name: string
  width: 1280 | 1920
  transition: Transition
  theme: VideoTheme
  voice: Narration
  speaker: 'Tingting' | 'Samantha'
  speed: number
  seconds: number
}
export type VideoFrame = { slide: VideoSlide; seconds: number; text: string }
export const videoDefaults: VideoOptions = {
  name: '演示',
  width: 1280,
  transition: 'fade',
  theme: 'light',
  voice: 'silent',
  speaker: 'Tingting',
  speed: 180,
  seconds: 5,
}
export const maxVideoPages = 100

export function mapVideo(sheets: Sheet[], title: string): VideoSource {
  const slides: VideoSlide[] = []
  for (const sheet of sheets) {
    for (const page of slidesFor(sheet)) {
      const t = page.topic
      const points = page.bullets.flatMap((b) => wrapPoint(b.title || '未命名主题', t.image ? 38 : 55))
      for (let i = 0; i < Math.max(points.length, 1); i += 4) {
        slides.push({
          title: t.title || '未命名主题',
          points: points.slice(i, i + 4),
          path: [sheet.title, ...page.path].filter(Boolean).join('   /   '),
          tint: page.tint,
          notes: i ? '' : page.notes,
          image: t.image?.src,
        })
      }
    }
  }
  return { slides, title }
}
export function scriptVideo(pages: ScriptPage[], title: string): VideoSource {
  return { title, slides: pages.map((page) => ({ ...page, tint: '#435de0', path: title })) }
}
export function narration(slide: VideoSlide, voice: Narration) {
  if (voice === 'silent') return ''
  const notes = slide.notes.trim()
  if (voice === 'notes' && notes) return notes
  return [slide.title, ...slide.points]
    .map((s) => s.trim().replace(/[，。、；：！？.,:;!?]+$/, ''))
    .filter(Boolean)
    .join('。\n')
}
export function videoPlan(
  slides: VideoSlide[],
  options: VideoOptions,
  edits: Record<number, PageEdit>,
  first: number,
  last: number,
) {
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 0 || last >= slides.length || first > last)
    throw new Error('请选择有效的起止页。')
  if (last - first + 1 > maxVideoPages) throw new Error('一次最多导出 ' + maxVideoPages + ' 页。请调整起止页。')
  const result: VideoFrame[] = []
  let length = 0,
    duration = 0
  for (let i = first; i <= last; i++) {
    const slide = slides[i],
      edit = edits[i]
    const text = options.voice === 'silent' ? '' : (edit?.text ?? narration(slide, options.voice)).trim()
    const seconds = edit?.seconds ?? options.seconds
    if (text.length > 3000) throw new Error('第 ' + (i + 1) + ' 页旁白超过 3000 字，请适当缩短。')
    if (!Number.isFinite(seconds) || seconds < 2 || seconds > 30)
      throw new Error('每页时长需要在 2 至 30 秒之间。')
    result.push({ slide, text, seconds })
    length += text.length
    duration += seconds
  }
  if (length > 30000) throw new Error('旁白超过 3 万字，请分段导出。')
  if (duration > 1800) throw new Error('单个视频最长 30 分钟，请缩短时长或选择部分页面。')
  return result
}
export const videoClock = (seconds: number) => {
  const rounded = Math.max(0, Math.round(seconds))
  return [Math.floor(rounded / 60), rounded % 60].map((n) => String(n).padStart(2, '0')).join(':')
}
const stamp = (ms: number) => {
  const n = Math.max(0, Math.round(ms))
  return (
    [Math.floor(n / 3600000), Math.floor(n / 60000) % 60, Math.floor(n / 1000) % 60]
      .map((v) => String(v).padStart(2, '0'))
      .join(':') +
    ',' +
    String(n % 1000).padStart(3, '0')
  )
}
export function captionLines(text: string) {
  const lines: string[] = []
  for (const paragraph of text.split(/\r?\n/)) {
    for (const chunk of paragraph
      .trim()
      .replace(/[。！？!?；;]+/g, '$&\n')
      .split('\n')) {
      for (const piece of wrapPoint(chunk, 29)) {
        const current = piece.trim()
        if (!current) continue
        const prefix = current.match(/^[。！？!?，、；;：:.”’）】]+/)?.[0]
        if (prefix && lines.length) {
          lines[lines.length - 1] += prefix
          if (current.length > prefix.length) lines.push(current.slice(prefix.length))
        } else lines.push(current)
      }
    }
  }
  return lines
}
// Timing uses actual rendered slide and voice durations, in milliseconds.
// Within a spoken paragraph estimate each line's share by visible length.
export function videoCaptions(frames: VideoFrame[], times: PageTime[]) {
  const cues: string[] = []
  if (frames.length !== times.length) throw new Error('无法匹配视频时间点。')
  for (let i = 0; i < times.length; i++) {
    const { start, end, speechEnd } = times[i],
      { text, slide } = frames[i]
    const lines = text ? captionLines(text) : [slide.title]
    const length = lines.reduce((n, s) => n + s.length, 0)
    const a = start + (text ? 350 : 0),
      b = text ? speechEnd : end
    let count = 0
    for (const line of lines) {
      const from = a + ((b - a) * count) / length
      count += line.length
      const to = a + ((b - a) * count) / length
      cues.push(
        [
          String(cues.length + 1),
          stamp(from) + ' --> ' + stamp(to),
          line.replace(/\s+/g, ' ').replaceAll('-->', '→'),
        ].join('\r\n'),
      )
    }
  }
  return cues.join('\r\n\r\n') + '\r\n'
}
