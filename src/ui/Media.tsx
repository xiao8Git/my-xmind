import { useEffect, useRef, useState } from 'react'
import { Download, Film, FileAudio, Mic, Square, Trash2 } from 'lucide-react'
import { editor as e, useSession } from '../core/editor'
import { id, newTopic, type Topic } from '../core/model'
import { indexTree, insert } from '../core/tree'
import { typeset } from '../io/formula'
import { raster } from '../io/render'
import { clearAudio, clearImage } from '../io/files'
import { fileBytes, importAsset } from '../io/assets'
import { download, windowsApp } from '../io/bridge'
import type { MovieOptions } from '../io/material'
import { MB } from '../io/archive'
import { Button, Dialog, DialogButtons } from './common'

const formulas = [
  ['平方和', 'a^2+b^2=c^2'],
  ['分式', '\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}'],
  ['求和', '\\sum_{i=1}^{n}i=\\frac{n(n+1)}{2}'],
  ['积分', '\\int_0^1x^2\\,dx=\\frac{1}{3}'],
  ['矩阵', '\\begin{pmatrix}a & b\\\\ c & d\\end{pmatrix}'],
]
export function FormulaDialog() {
  const { key, sid } = useSession(),
    t = e.node
  const [source, setSource] = useState(t.zt?.math ?? formulas[0][1])
  const [image, setImage] = useState<ReturnType<typeof typeset>>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const child = !!t.image && !t.zt?.math && !t.image.isMathJaxImage
  useEffect(() => {
    setImage(undefined)
    setError('')
    const timer = setTimeout(() => {
      try {
        setImage(typeset(source))
      } catch (err) {
        setError(err instanceof Error ? err.message : '无法显示公式。')
      }
    }, 180)
    return () => clearTimeout(timer)
  }, [source])
  async function save() {
    if (!image || !e.writable() || busy) return
    try {
      setBusy(true)
      const data = await raster(image, 3, 4000)
      if (e.get().key !== key || sid !== e.get().sid || e.get().modal !== 'math' || !e.index.has(t.id)) return
      const path = 'resources/' + id() + '.png'
      const next = child ? newTopic('公式') : undefined
      const ratio = Math.min(1, 360 / image.w, 200 / image.h)
      const target = next?.id ?? t.id
      if (
        e.change(
          (sheet, doc) => {
            const current = indexTree(sheet.rootTopic).get(t.id)!.node
            if (next) insert(current, [next])
            const node = next ?? current
            clearImage(node)
            ;(node.zt ??= {}).math = source.trim()
            doc.assets[path] = data
            node.image = {
              src: 'xap:' + path,
              width: Math.round(image.w * ratio),
              height: Math.round(image.h * ratio),
              isMathJaxImage: true,
            }
          },
          { ids: [target] },
        )
      ) {
        e.show(null)
        e.select([target], true)
        e.notify('已插入公式。点击公式可重新编辑。')
      }
    } catch (err) {
      e.error(err)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog title={t.zt?.math ? '编辑数学公式' : '插入数学公式'} width={510}>
      <div className="dialog-body">
        <label className="stack">
          LaTeX 公式
          <textarea
            className="latex-input"
            value={source}
            maxLength={2048}
            aria-label="LaTeX 公式"
            autoFocus
            spellCheck={false}
            onChange={(ev) => setSource(ev.target.value)}
            onKeyDown={(ev) => {
              if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') void save()
            }}
            rows={4}
          />
        </label>
        <div className="formula-presets">
          {formulas.map(([name, value]) => (
            <button key={name} onClick={() => setSource(value)}>
              {name}
            </button>
          ))}
        </div>
        <div className="formula-preview" aria-live="polite">
          {image ? (
            <img alt="公式预览" src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(image.xml)} />
          ) : error ? (
            <p className="danger">{error}</p>
          ) : (
            <small>正在排版…</small>
          )}
        </div>
        <small>
          {child
            ? '这个主题已有图片，公式将插入到新子主题中。'
            : '直接输入公式，不用添加 $ 符号。支持常用数学符号和 AMS 环境。'}
        </small>
      </div>
      <DialogButtons
        ok={busy ? '正在生成…' : t.zt?.math ? '保存修改' : '插入公式'}
        disabled={!image || busy}
        onClick={() => void save()}
      />
    </Dialog>
  )
}
const audioTypes: Record<string, string> = {
  mp3: 'audio/mpeg',
  mp4: 'audio/mp4',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  aiff: 'audio/aiff',
  aif: 'audio/aiff',
  aac: 'audio/aac',
  webm: 'audio/webm',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  caf: 'audio/x-caf',
}
const audioType = (file: string) => audioTypes[file.toLowerCase().split('.').at(-1) ?? '']
const mimeForRecording = () =>
  ['audio/mp4', 'audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm'].find((m) =>
    MediaRecorder.isTypeSupported(m),
  )
const audioAccept = Object.keys(audioTypes)
  .map((k) => '.' + k)
  .join(',')
const killStream = (stream?: MediaStream) => stream?.getTracks().forEach((t) => t.stop())
const clock = (seconds: number) => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
function Player({ name, data, file }: { name: string; data?: Uint8Array; file?: File }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    if (!data && !file) return
    const blob = file ?? new Blob([new Uint8Array(data!)], { type: audioType(name) || 'audio/mpeg' })
    const src = URL.createObjectURL(blob)
    setUrl(src)
    return () => URL.revokeObjectURL(src)
  }, [file, data, name])
  return (
    <div className="voice-player">
      <b>{name}</b>
      {url ? <audio src={url} controls preload="metadata" /> : <small>未找到音频资源。</small>}
      {data && (
        <button className="text-btn" onClick={() => void download(name, data, audioType(name)).catch(e.error)}>
          <Download size={14} />
          保存音频
        </button>
      )}
    </div>
  )
}
export function AudioCard({ t }: { t: Topic }) {
  const a = t.zt?.audio
  if (!a) return null
  return <Player name={a.name} data={fileBytes(a.src, e.get().doc.assets)} />
}
const voiceLanguages = {
  zh: '普通话',
  auto: '自动识别',
  en: '英语',
  ja: '日语',
  ko: '韩语',
  fr: '法语',
  de: '德语',
  es: '西班牙语',
  pt: '葡萄牙语',
  it: '意大利语',
  ru: '俄语',
}
export function AudioDialog({
  transcribe,
  movie,
  close,
}: {
  transcribe?: (file: File, language: string, timed: boolean) => void
  movie?: (options: MovieOptions) => void
  close?: () => void
} = {}) {
  const [timed, timestamps] = useState(false)
  const [video, switchMode] = useState(false)
  const [videoAudio, setAudio] = useState(true)
  const [interval, chooseInterval] = useState(0)
  const { key, sid, readonly: viewer } = useSession(),
    t = e.node
  const readonly = viewer && !transcribe
  const [language, chooseLanguage] = useState('zh')
  const [file, setFile] = useState<File>()
  const [time, setTime] = useState(0)
  const [state, setState] = useState<'ready' | 'permission' | 'recording' | 'saving'>('ready')
  const [error, setError] = useState('')
  const audioInput = useRef<HTMLInputElement>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const mounted = useRef(true)
  const existing = t.zt?.audio
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      const rec = recorder.current
      if (rec?.state === 'recording') rec.stop()
      killStream(rec?.stream)
    }
  }, [])
  useEffect(() => {
    if (state !== 'recording') return
    const start = Date.now()
    const timer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - start) / 1000)
      setTime(elapsed)
      if (elapsed >= 1800 && recorder.current?.state === 'recording') recorder.current.stop()
    }, 250)
    return () => clearInterval(timer)
  }, [state])
  function check(file: File) {
    if (!audioType(file.name)) return setError('请选择 MP3、M4A、WAV、AIFF、AAC 或系统支持的其他音频。')
    if (!file.size || file.size > 48 * MB) return setError('文件为空或超过 48 MB。')
    setError('')
    setFile(file)
  }
  async function record() {
    if (state !== 'ready' || readonly) return
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setError('当前环境无法录音，请选择已有音频，或在支持录音的浏览器中使用。')
      return
    }
    setState('permission')
    setError('')
    let stream: MediaStream | undefined
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!mounted.current) {
        killStream(stream)
        return
      }
      const mime = mimeForRecording()
      const rec = new MediaRecorder(
        stream,
        mime ? { mimeType: mime, audioBitsPerSecond: 96000 } : { audioBitsPerSecond: 96000 },
      )
      recorder.current = rec
      const data: Blob[] = []
      let size = 0
      rec.ondataavailable = (ev) => {
        if (ev.data.size) {
          size += ev.data.size
          data.push(ev.data)
        }
        if (size > 47 * MB && rec.state === 'recording') rec.stop()
      }
      rec.onerror = () => {
        killStream(stream)
        setError('录音中断，请检查麦克风权限。')
        setState('ready')
      }
      rec.onstop = () => {
        killStream(stream)
        if (!mounted.current) return
        setState('ready')
        const type = rec.mimeType || data[0]?.type || mime || 'audio/webm'
        const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm'
        check(
          new File(data, '语音备注-' + new Date().toISOString().slice(0, 19).replace(/:/g, '-') + '.' + ext, {
            type,
          }),
        )
      }
      rec.start(1000)
      setTime(0)
      setState('recording')
    } catch {
      killStream(stream)
      setState('ready')
      setError('无法访问麦克风。请确认已授权，或选择本地音频。')
    }
  }
  async function save() {
    if (!file || !e.writable() || state !== 'ready') return
    setState('saving')
    try {
      const asset = await importAsset(file, false)
      if (!mounted.current || e.get().key !== key || e.get().sid !== sid || !e.index.has(t.id)) return
      e.change((sheet, doc) => {
        const node = indexTree(sheet.rootTopic).get(t.id)!.node
        clearAudio(node)
        doc.assets[asset.path] = asset.data
        ;(node.zt ??= {}).audio = { src: asset.src, name: file.name }
        if (!node.href) {
          node.href = asset.src
          node.zt.attachmentName = file.name
        }
      })
      e.show(null)
      e.notify('已添加语音备注')
    } catch (err) {
      e.error(err)
    } finally {
      setState('ready')
    }
  }
  function convert() {
    if (!transcribe) return
    if (file) return transcribe(file, language, timed)
    if (!existing) return
    const bytes = fileBytes(existing.src, e.get().doc.assets)
    if (!bytes) return setError('缺少音频资源，无法转写。')
    transcribe(
      new File([new Uint8Array(bytes)], existing.name, { type: audioType(existing.name) }),
      language,
      timed,
    )
  }
  const languageField = (
    <label className="stack">
      语音语言
      <select aria-label="语音语言" value={language} onChange={(ev) => chooseLanguage(ev.target.value)}>
        {Object.entries(voiceLanguages).map(([k, s]) => (
          <option key={k} value={k}>
            {s}
          </option>
        ))}
      </select>
    </label>
  )
  const tabs = movie && (
    <div className="row">
      <Button className="grow" active={!video} icon={Mic} onClick={() => switchMode(false)}>
        录音 / 音频
      </Button>
      <Button
        className="grow"
        active={video}
        icon={Film}
        data-ai-video=""
        disabled={state !== 'ready'}
        onClick={() => switchMode(true)}
      >
        视频转文字
      </Button>
    </div>
  )
  if (video && movie)
    return (
      <Dialog title="从本地视频提取文字" width={455} close={close}>
        <div className="dialog-body">
          {tabs}
          <p>从会议、课程或采访中提取带时间的文字。音频和画面留在本机，生成前可以编辑材料。</p>
          <label className="row">
            <input
              type="checkbox"
              checked={videoAudio}
              onChange={(ev) => {
                setAudio(ev.target.checked)
                if (!ev.target.checked && !interval) chooseInterval(20)
              }}
            />
            转写第一条音轨
          </label>
          {videoAudio && languageField}
          <label className="stack">
            画面文字识别
            <select
              aria-label="视频画面识别"
              value={interval}
              onChange={(ev) => chooseInterval(Number(ev.target.value))}
            >
              {videoAudio && <option value={0}>不读取画面</option>}
              {[10, 20, 30, 60].map((n) => (
                <option key={n} value={n}>
                  每 {n} 秒识别一帧
                </option>
              ))}
            </select>
          </label>
          <small>
            {windowsApp
              ? '请选择 30 分钟、512 MB 内的 MP4 或 WebM 文件。'
              : '请选择 30 分钟内的 MP4、MOV 或 M4V 文件。'}
            识别会略过连续相同的文字，快速切换的画面可能遗漏。请核对结果。
          </small>
        </div>
        <DialogButtons
          ok="选择视频并提取"
          close={close}
          disabled={!videoAudio && !interval}
          onClick={() => movie({ language, voice: videoAudio, interval })}
        />
      </Dialog>
    )
  return (
    <Dialog title={transcribe ? '语音转文字' : '语音备注'} width={455} close={close}>
      <div className="dialog-body">
        {tabs}
        {file ? (
          <Player name={file.name} file={file} />
        ) : existing ? (
          <AudioCard t={t} />
        ) : transcribe ? (
          <p>录制一段话或选择音频，在本机转写成参考材料。核对文字后可生成导图、提取待办或撰写摘要。</p>
        ) : (
          <p>选择音频或录一段话，试听后添加到「{t.title.slice(0, 40)}」。</p>
        )}
        {!readonly && (
          <>
            <div className="row">
              {state === 'recording' ? (
                <Button
                  icon={Square}
                  className="outline grow danger"
                  onClick={() => {
                    if (recorder.current?.state === 'recording') recorder.current.stop()
                  }}
                >
                  停止录音 · {clock(time)}
                </Button>
              ) : (
                <Button
                  icon={Mic}
                  className="outline grow"
                  disabled={state !== 'ready'}
                  onClick={() => void record()}
                >
                  {state === 'permission' ? '正在请求麦克风…' : '开始录音'}
                </Button>
              )}
              <input
                type="file"
                hidden
                ref={audioInput}
                data-audio-input=""
                accept={audioAccept}
                disabled={state !== 'ready'}
                onChange={(ev) => {
                  const picked = ev.target.files?.[0]
                  ev.target.value = ''
                  if (picked) check(picked)
                }}
              />
              <Button
                icon={FileAudio}
                className="outline grow"
                disabled={state !== 'ready'}
                onClick={() => audioInput.current?.click()}
              >
                选择音频
              </Button>
            </div>
            {transcribe && languageField}
            {transcribe && (
              <label className="row">
                <input type="checkbox" checked={timed} onChange={(ev) => timestamps(ev.target.checked)} />
                保留时间，支持导出 SRT 字幕
              </label>
            )}
            <small>
              录音最长 30 分钟，音频文件最大 48 MB。
              {transcribe
                ? '录音只在本机转写，生成时仅使用转写文字。请核对人名、数字和日期。'
                : '点击保存前，录音仅用于本机试听。'}
              {existing && !transcribe ? '保存将替换原有语音。' : ''}
            </small>
            {!transcribe && existing && !file && state === 'ready' && (
              <button
                className="text-btn danger"
                onClick={() => {
                  e.update(clearAudio, [t.id])
                  e.show(null)
                }}
              >
                <Trash2 size={14} />
                移除语音备注
              </button>
            )}
          </>
        )}
        {error && (
          <p className="danger" role="alert">
            {error}
          </p>
        )}
      </div>
      {!readonly &&
        (transcribe ? (
          <DialogButtons
            ok="本机转写"
            close={close}
            disabled={(!file && !existing) || state !== 'ready'}
            onClick={convert}
          />
        ) : (
          <DialogButtons ok="保存语音" disabled={!file || state !== 'ready'} onClick={() => void save()} />
        ))}
    </Dialog>
  )
}
