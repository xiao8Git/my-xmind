import { id } from '../core/model'
import { native } from './bridge'
import { fromBase64, toBase64 } from './assets'
import type { Material, MovieOptions } from './material'
import { MB } from './archive'

async function operation<T>(action: string, values: Record<string, unknown>, signal: AbortSignal) {
  signal.throwIfAborted()
  const requestId = id()
  const abort = () => void native('cancelModel', { requestId }).catch(() => {})
  signal.addEventListener('abort', abort, { once: true })
  try {
    const reply = await native<T>(action, { requestId, ...values })
    signal.throwIfAborted()
    return reply
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

export async function windowsOCR(image: Uint8Array, signal: AbortSignal) {
  return operation<Material>('extractText', { image: toBase64(image) }, signal)
}
export async function windowsSpeech(text: string, language: string, signal: AbortSignal) {
  return fromBase64(await operation<string>('synthesize', { text, language }, signal))
}
export async function windowsRecording(file: File, language: string, timed: boolean, signal: AbortSignal) {
  signal.throwIfAborted()
  let pcm: AudioBuffer
  try {
    // decodeAudioData resamples to the requested context rate without
    // sending samples to a playback device.
    const context = new OfflineAudioContext(1, 1, 16000)
    pcm = await context.decodeAudioData(await file.arrayBuffer())
  } catch {
    throw Error('无法读取音轨，请尝试 WAV、MP3 或 WebM 格式。')
  }
  signal.throwIfAborted()
  if (pcm.duration < 0.5 || pcm.duration > 1800) throw Error('音轨时长应在半秒到 30 分钟之间。')
  const samples = new Float32Array(pcm.length)
  for (let ch = 0; ch < pcm.numberOfChannels; ch++) {
    const data = pcm.getChannelData(ch)
    for (let i = 0; i < samples.length; i++) samples[i] += data[i] / pcm.numberOfChannels
  }
  return operation<Material>('transcribe', { pcm: new Uint8Array(samples.buffer), language, timed }, signal)
}

function pickVideo(signal: AbortSignal) {
  return new Promise<File | undefined>((resolve, reject) => {
    const field = document.createElement('input')
    field.type = 'file'
    field.accept = '.mp4,.m4v,.webm,.mov'
    const stop = () => reject(signal.reason)
    signal.addEventListener('abort', stop, { once: true })
    const finish = () => {
      signal.removeEventListener('abort', stop)
      resolve(field.files?.[0])
    }
    field.onchange = finish
    field.oncancel = finish
    field.click()
  })
}
function until(video: HTMLVideoElement, kind: 'loadeddata' | 'seeked', signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    const done = () => {
      clean()
      resolve()
    }
    const error = () => {
      clean()
      reject(signal.aborted ? signal.reason : Error('无法解码此视频，请使用 MP4 或 WebM。'))
    }
    const timer = setTimeout(error, 18000)
    function clean() {
      clearTimeout(timer)
      video.removeEventListener(kind, done)
      signal.removeEventListener('abort', error)
      video.removeEventListener('error', error)
    }
    video.addEventListener(kind, done)
    signal.addEventListener('abort', error, { once: true })
    video.addEventListener('error', error)
  })
}
const seconds = (n: number) =>
  String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0') + '.00'
export async function windowsMovie(options: MovieOptions, signal: AbortSignal): Promise<Material | null> {
  signal.throwIfAborted()
  const file = await pickVideo(signal)
  if (!file) return null
  if (file.size > 512 * MB) throw Error('请选择 512 MB 以内的视频。')
  const video = document.createElement('video')
  const url = URL.createObjectURL(file)
  const lines: { time: number; value: string }[] = []
  const warnings: string[] = []
  try {
    video.muted = true
    video.preload = 'auto'
    const load = until(video, 'loadeddata', signal)
    video.src = url
    await load
    if (!(video.duration > 0 && video.duration <= 1800)) throw Error('请选择 30 分钟内的视频。')
    if (options.voice) {
      try {
        const result = await windowsRecording(file, options.language, true, signal)
        for (const value of result.text.split('\n')) {
          const m = /^\[(\d+):([\d.]+)/.exec(value)
          if (m) lines.push({ time: Number(m[1]) * 60 + Number(m[2]), value })
        }
      } catch (error) {
        signal.throwIfAborted()
        if (!options.interval) throw error
        warnings.push('没有成功转写音轨。')
      }
    }
    if (options.interval > 0) {
      const canvas = document.createElement('canvas')
      const scale = Math.min(1, 1920 / Math.max(video.videoWidth, video.videoHeight))
      canvas.width = Math.round(video.videoWidth * scale)
      canvas.height = Math.round(video.videoHeight * scale)
      const ctx = canvas.getContext('2d')!
      let previous = ''
      const step = Math.max(options.interval, Math.ceil(video.duration / 180))
      if (step > options.interval) warnings.push('视频较长，已改为每 ' + step + ' 秒取一帧。')
      for (let t = 0; t < video.duration; t += step) {
        signal.throwIfAborted()
        if (t > 0) {
          const waiting = until(video, 'seeked', signal)
          video.currentTime = t
          await waiting
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
        const image = canvas.toDataURL('image/png').split(',')[1]
        let text = ''
        try {
          text = (await operation<Material>('extractText', { image }, signal)).text.trim()
        } catch (error) {
          signal.throwIfAborted()
          if (!lines.length) throw error
          warnings.push('未完成画面识字。')
          break
        }
        const key = text.replace(/\s+/g, '')
        if (key && key !== previous) lines.push({ time: t, value: '【画面 ' + seconds(t) + '】\n' + text })
        previous = key
      }
    }
    if (!lines.length) throw Error('视频中没有可用文字或语音。')
    const text = lines
      .sort((a, b) => a.time - b.time)
      .map((row) => row.value)
      .join('\n')
    return {
      text: text.slice(0, 120000).replace(/[\ud800-\udbff]$/, ''),
      partial: text.length > 120000,
      warning: warnings.join(' ') || undefined,
    }
  } finally {
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}
