import { id, type Assets } from '../core/model'
import type { PageTime, VideoFrame, VideoOptions, VideoResult } from '../core/video'
import { windowsSpeech } from './windowsMedia'
import { download, macApp, windowsApp, native, safeFileName } from './bridge'
import { drawVideoSlide } from './video-slide'

declare global {
  interface Window {
    zhituVideoProgress?: (requestId: string, count: number) => void
  }
}
type Progress = (status: string, value: number) => void
const progressHandlers = new Map<string, (count: number) => void>()
if (macApp) window.zhituVideoProgress = (key, count) => progressHandlers.get(key)?.(count)

export function videoFormat() {
  if (macApp) return { ext: 'mp4', mime: 'video/mp4' }
  if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) return
  const mime = [
    'video/mp4;codecs=avc1.42E01F',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ].find((m) => MediaRecorder.isTypeSupported(m))
  return mime ? { mime, ext: mime.startsWith('video/mp4') ? 'mp4' : 'webm' } : undefined
}
type Page = { image: string; seconds: number; text: string }
async function desktop(name: string, pages: Page[], opts: VideoOptions, signal: AbortSignal, report: Progress) {
  const requestId = id()
  const cancel = () => void native('cancelModel', { requestId }).catch(() => {})
  signal.addEventListener('abort', cancel, { once: true })
  progressHandlers.set(requestId, (n) =>
    report(
      n === pages.length ? '合并音轨和画面' : '正在编码第 ' + (n + 1) + ' 页',
      0.3 + (0.64 * n) / pages.length,
    ),
  )
  try {
    report('正在编码第 1 页', 0.3)
    const result = await native<VideoResult | null>('presentationVideo', {
      requestId,
      name,
      pages,
      width: opts.width,
      transition: opts.transition,
      speaker: opts.speaker,
      speed: opts.speed,
    })
    signal.throwIfAborted()
    return result
  } catch (err) {
    signal.throwIfAborted()
    throw err
  } finally {
    progressHandlers.delete(requestId)
    signal.removeEventListener('abort', cancel)
  }
}
function load(page: Page) {
  const pic = new Image()
  pic.src = 'data:image/jpeg;base64,' + page.image
  return pic.decode().then(() => pic)
}
async function browser(
  name: string,
  mime: string,
  pages: Page[],
  opts: VideoOptions,
  signal: AbortSignal,
  report: Progress,
) {
  const voice = pages.some((p) => p.text)
  if (voice && !windowsApp) throw new Error('配音需要桌面版。')
  const width = opts.width,
    height = (width * 9) / 16
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { alpha: false })!
  let first = await load(pages[0])
  signal.throwIfAborted()
  ctx.drawImage(first, 0, 0)
  const stream = canvas.captureStream(24)
  const chunks: Blob[] = []
  let recorder: MediaRecorder | undefined
  const times: PageTime[] = []
  let elapsed = 0
  const audio = voice ? new AudioContext() : undefined
  const tracks: (AudioBuffer | undefined)[] = []
  const rate = opts.speed / 180
  try {
    let audioBytes = 0
    for (const [i, page] of pages.entries()) {
      signal.throwIfAborted()
      let clip: AudioBuffer | undefined
      if (audio && page.text.trim()) {
        report('正在本机生成第 ' + (i + 1) + ' 页配音', 0.3)
        const wave = await windowsSpeech(page.text, opts.speaker === 'Tingting' ? 'zh' : 'en', signal)
        clip = await audio.decodeAudioData(new Uint8Array(wave).buffer)
        audioBytes += clip.length * clip.numberOfChannels * 4
        if (audioBytes > 180 * 1024 * 1024) throw Error('配音过长，请分段导出。')
      }
      tracks.push(clip)
      const speech = clip ? Math.ceil((clip.duration * 1000) / rate) : 0
      const duration = Math.max(page.seconds * 1000, speech + 500)
      times.push({ start: elapsed, end: elapsed + duration, speechEnd: elapsed + speech })
      elapsed += duration
    }
    let target: MediaStreamAudioDestinationNode | undefined
    if (audio) {
      await audio.resume()
      target = audio.createMediaStreamDestination()
      stream.addTrack(target.stream.getAudioTracks()[0])
    }
    signal.throwIfAborted()
    recorder = new MediaRecorder(stream, {
      mimeType: mime,
      videoBitsPerSecond: width === 1920 ? 7_200_000 : 4_800_000,
    })
    const record = recorder
    let size = 0,
      failure: Error | undefined
    record.ondataavailable = (ev) => {
      if (ev.data.size) {
        size += ev.data.size
        if (size > 256 * 1024 * 1024) failure = new Error('视频太大，请减少页数或降低清晰度。')
        else chunks.push(ev.data)
      }
    }
    const finish = new Promise<void>((done) => {
      record.onstop = () => done()
    })
    record.onerror = () => {
      failure = new Error('视频编码失败，请缩小范围或降低分辨率。')
    }
    record.start(1000)
    const start = performance.now()
    if (audio && target) {
      const at = audio.currentTime
      for (const [index, clip] of tracks.entries()) {
        if (!clip) continue
        const sound = audio.createBufferSource()
        sound.buffer = clip
        sound.playbackRate.value = rate
        sound.connect(target)
        sound.start(at + times[index].start / 1000)
      }
    }
    const pause = async (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
    let previous: HTMLImageElement | undefined
    for (let i = 0; i < pages.length; i++) {
      const next = i + 1 < pages.length ? load(pages[i + 1]).catch(() => undefined) : undefined
      const page = times[i]
      let t = performance.now() - start
      do {
        signal.throwIfAborted()
        if (failure) throw failure
        if (record.state === 'inactive' || document.visibilityState === 'hidden')
          throw new Error('录制被中断。请让本页保持在前台，重新导出。')
        const f = Math.max(0, Math.min(1, (t - page.start) / 416))
        const ease = f * f * (3 - 2 * f)
        ctx.save()
        if (previous && opts.transition !== 'cut' && ease < 1) {
          ctx.drawImage(previous, 0, 0)
          if (opts.transition === 'fade') ctx.globalAlpha = ease
          else {
            ctx.beginPath()
            ctx.rect(0, 0, width * ease, height)
            ctx.clip()
          }
        }
        ctx.drawImage(first, 0, 0)
        ctx.restore()
        report('正在实时录制第 ' + (i + 1) + ' 页 · 请保持前台', 0.3 + (0.69 * t) / elapsed)
        await pause(Math.max(1, Math.min(page.end - t, f < 1 ? 40 : 125)))
        t = performance.now() - start
      } while (t < page.end)
      previous = first
      if (next) {
        const image = await next
        if (!image) throw new Error('画面解码失败。')
        first = image
      }
    }
    record.stop()
    await finish
    if (failure) throw failure
    signal.throwIfAborted()
    if (!size) throw new Error('没有录制到画面，请保持应用在前台。')
    const data = await new Blob(chunks, { type: mime }).arrayBuffer()
    signal.throwIfAborted()
    const saved = await download(name, new Uint8Array(data), mime)
    return saved ? { name: saved.name, times } : null
  } finally {
    if (recorder && recorder.state !== 'inactive') recorder.stop()
    stream.getTracks().forEach((t) => t.stop())
    if (audio) void audio.close()
    canvas.width = canvas.height = 1
  }
}
export async function makeVideo(
  frames: VideoFrame[],
  assets: Assets,
  opts: VideoOptions,
  signal: AbortSignal,
  report: Progress,
): Promise<VideoResult | null> {
  signal.throwIfAborted()
  const format = videoFormat()
  if (!format) throw new Error('当前浏览器无法录制演示视频，请使用 Mac 版或支持录屏的浏览器。')
  const name = safeFileName(opts.name.trim().slice(0, 110) || '演示') + '.' + format.ext
  const pages: Page[] = []
  let size = 0
  await document.fonts?.ready
  for (let i = 0; i < frames.length; i++) {
    signal.throwIfAborted()
    const { slide, text, seconds } = frames[i]
    report('正在绘制 ' + (i + 1) + ' / ' + frames.length, (0.3 * i) / frames.length)
    try {
      const canvas = await drawVideoSlide(slide, assets, i, frames.length, opts.width, opts.theme, signal)
      const image = canvas.toDataURL('image/jpeg', 0.94)
      canvas.width = canvas.height = 1
      if (!image.startsWith('data:image/jpeg;base64,')) throw new Error('无法生成视频画面。')
      size += image.length
      if (size > 63_000_000) throw new Error('画面数据量较大，请降低清晰度或分段导出。')
      pages.push({ image: image.split(',')[1], text, seconds })
    } catch (error) {
      signal.throwIfAborted()
      throw new Error('第 ' + (i + 1) + ' 页：' + (error instanceof Error ? error.message : '无法绘制画面。'))
    }
    await new Promise((done) => setTimeout(done, 0))
  }
  signal.throwIfAborted()
  return macApp
    ? desktop(name, pages, opts, signal, report)
    : browser(name, format.mime, pages, opts, signal, report)
}
