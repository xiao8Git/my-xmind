import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, FileVideo, LoaderCircle, RotateCcw, Subtitles } from 'lucide-react'
import {
  videoDefaults,
  videoClock,
  videoPlan,
  videoCaptions,
  maxVideoPages,
  narration,
  type VideoOptions,
  type VideoSource,
  type PageEdit,
  type VideoResult,
  type VideoFrame,
} from '../core/video'
import type { Assets } from '../core/model'
import { makeVideo, videoFormat } from '../io/video'
import { drawVideoSlide } from '../io/video-slide'
import { macApp, windowsApp, desktopApp, download } from '../io/bridge'
import { utf8 } from '../io/archive'
import { Button, Dialog, Row } from './common'
import './video.css'

const message = (error: unknown) =>
  error instanceof Error ? error.message : typeof error === 'string' ? error : '无法制作视频。'
type Status = { text: string; value: number }

export function VideoDialog({
  source,
  assets,
  close,
}: {
  source: VideoSource
  assets: Assets
  close: () => void
}) {
  const [book] = useState(source)
  const [files] = useState(assets)
  const [options, configure] = useState<VideoOptions>({ ...videoDefaults, name: book.title.slice(0, 90) })
  const [edits, revise] = useState<Record<number, PageEdit>>({})
  const narrationDrafts = useRef<Record<string, Record<number, string>>>({})
  const [first, from] = useState(0)
  const [last, to] = useState(Math.min(book.slides.length, maxVideoPages) - 1)
  const [index, go] = useState(0)
  const [error, fail] = useState('')
  const [previewError, explain] = useState('')
  const [progress, report] = useState<Status>()
  const [result, store] = useState<{ movie: VideoResult; frames: VideoFrame[] }>()
  const current = useRef<AbortController | null>(null)
  const preview = useRef<HTMLCanvasElement>(null)
  const format = videoFormat()
  const slides = book.slides
  const page = slides[index]
  const voice = options.voice !== 'silent'
  const edit = edits[index]
  const text = edit?.text ?? narration(page, options.voice)
  const busy = !!progress
  const plan = useMemo(() => {
    try {
      const frames = videoPlan(slides, options, edits, first, last)
      return { frames, duration: frames.reduce((sum, v) => sum + v.seconds, 0) }
    } catch (err) {
      return { error: message(err) }
    }
  }, [slides, edits, options, first, last])
  useEffect(() => {
    const controller = new AbortController()
    explain('')
    void drawVideoSlide(
      page,
      files,
      index - first,
      last - first + 1,
      options.width,
      options.theme,
      controller.signal,
    )
      .then((image) => {
        const el = preview.current
        if (!controller.signal.aborted && el) {
          el.width = image.width
          el.height = image.height
          el.getContext('2d')!.drawImage(image, 0, 0)
        }
        image.width = image.height = 1
      })
      .catch((err) => {
        if (!controller.signal.aborted) explain(message(err))
      })
    return () => controller.abort()
  }, [page, files, index, first, last, options.width, options.theme])
  useEffect(
    () => () => {
      current.current?.abort()
      current.current = null
    },
    [],
  )
  function update(patch: Partial<VideoOptions>) {
    if (patch.voice !== undefined && patch.voice !== options.voice) {
      const next: Record<number, PageEdit> = {}
      const texts: Record<number, string> = {}
      for (const [i, v] of Object.entries(edits)) {
        if (v.seconds) next[Number(i)] = { seconds: v.seconds }
        if (v.text !== undefined) texts[Number(i)] = v.text
      }
      narrationDrafts.current[options.voice] = texts
      for (const [i, text] of Object.entries(narrationDrafts.current[patch.voice] ?? {})) {
        next[Number(i)] = { ...next[Number(i)], text }
      }
      revise(next)
    }
    store(undefined)
    configure({ ...options, ...patch })
    fail('')
  }
  function change(patch: PageEdit) {
    store(undefined)
    revise({ ...edits, [index]: { ...edit, ...patch } })
    fail('')
  }
  function range(start: number, end: number) {
    const a = Math.max(0, Math.min(start, slides.length - 1))
    const b = Math.max(a, Math.min(end, slides.length - 1))
    store(undefined)
    from(a)
    to(b)
    go(Math.min(Math.max(index, a), b))
    fail('')
  }
  async function save() {
    if (!plan.frames || current.current) return
    const ac = new AbortController()
    current.current = ac
    fail('')
    store(undefined)
    report({ text: '正在准备画面', value: 0 })
    try {
      const movie = await makeVideo(plan.frames, files, options, ac.signal, (text, value) => {
        if (!ac.signal.aborted) report({ text, value })
      })
      if (movie && !ac.signal.aborted) store({ movie, frames: plan.frames })
    } catch (err) {
      if (!ac.signal.aborted) fail(message(err))
    } finally {
      if (current.current === ac) {
        report(undefined)
        current.current = null
      }
    }
  }
  async function subtitles() {
    if (!result) return
    const { movie, frames } = result
    try {
      await download(
        movie.name.replace(/\.(mp4|webm)$/i, '') + '-字幕.srt',
        utf8(videoCaptions(frames, movie.times)),
        'application/x-subrip',
      )
    } catch (err) {
      fail(message(err))
    }
  }
  function stop() {
    current.current?.abort()
    current.current = null
    report(undefined)
  }
  const option = (
    k: 'theme' | 'transition' | 'speaker' | 'voice',
    label: string,
    values: Record<string, string>,
  ) => (
    <Row title={label}>
      <select
        aria-label={label}
        disabled={busy}
        value={options[k]}
        onChange={(ev) => update({ [k]: ev.target.value })}
      >
        {Object.entries(values).map(([v, text]) => (
          <option value={v} key={v}>
            {text}
          </option>
        ))}
      </select>
    </Row>
  )
  const count = last - first + 1
  return (
    <Dialog title="导出演示视频" className="video-dialog" width={984} close={close}>
      <div className="video-layout">
        <section className="video-preview">
          <div className="video-stage">
            <canvas ref={preview} aria-label="视频预览" width={1280} height={720} />
            {previewError && <div role="alert">{previewError}</div>}
          </div>
          <div className="video-nav">
            <Button
              tip="预览上一页"
              icon={ChevronLeft}
              disabled={busy || index <= first}
              onClick={() => go(index - 1)}
            />
            <span>
              第 {index + 1} 页　/　共 {slides.length} 页
            </span>
            <Button
              tip="预览下一页"
              icon={ChevronRight}
              disabled={busy || index >= last}
              onClick={() => go(index + 1)}
            />
            <select
              aria-label="本页时长"
              disabled={busy}
              value={edit?.seconds ?? 0}
              onChange={(ev) => change({ seconds: Number(ev.target.value) || undefined })}
            >
              <option value={0}>默认时长</option>
              {[2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 30].map((i) => (
                <option key={i} value={i}>
                  本页 {i} 秒
                </option>
              ))}
            </select>
          </div>
          {voice ? (
            <div className="video-script">
              <Row title="本页旁白">
                <button
                  className="text-btn"
                  disabled={busy || edit?.text === undefined}
                  onClick={() => change({ text: undefined })}
                >
                  <RotateCcw size={13} /> 恢复原文
                </button>
              </Row>
              <textarea
                rows={4}
                maxLength={3000}
                aria-label="本页旁白"
                placeholder="留空则本页静音"
                value={text}
                disabled={busy}
                onChange={(ev) => change({ text: ev.target.value })}
              />
              <small>仅用于本次视频。语音较长时会自动延长本页。两种配音方式可分别编辑。</small>
            </div>
          ) : (
            <div className="video-brief">
              <b>预览每一页</b>
              <small>
                用左右箭头检查导出画面，可以单独调整每页时长。视频只显示标题、要点与主题附图。
                {macApp
                  ? '配音默认关闭。'
                  : windowsApp
                    ? '按实际时长录制，支持本机配音，请保持在前台。'
                    : '浏览器按实际时长录制静音画面，请保持在前台。'}
              </small>
            </div>
          )}
        </section>
        <section className="video-settings">
          <label className="video-filename">
            文件名
            <input
              type="text"
              disabled={busy}
              value={options.name}
              aria-label="视频文件名"
              maxLength={105}
              onChange={(ev) => update({ name: ev.target.value })}
            />
          </label>
          <Row title="导出范围">
            <div className="video-range">
              <input
                type="number"
                disabled={busy}
                min={1}
                max={slides.length}
                value={first + 1}
                onFocus={(ev) => ev.currentTarget.select()}
                aria-label="开始页"
                onChange={(ev) => range((Number(ev.target.value) || 1) - 1, last)}
              />
              至
              <input
                type="number"
                disabled={busy}
                min={1}
                max={slides.length}
                value={last + 1}
                onFocus={(ev) => ev.currentTarget.select()}
                aria-label="结束页"
                onChange={(ev) => range(first, (Number(ev.target.value) || 1) - 1)}
              />
              页
            </div>
          </Row>
          <Row title="清晰度">
            <select
              aria-label="视频清晰度"
              disabled={busy}
              value={options.width}
              onChange={(ev) => update({ width: Number(ev.target.value) === 1920 ? 1920 : 1280 })}
            >
              <option value="1280">高清 · 720p</option>
              <option value="1920">全高清 · 1080p</option>
            </select>
          </Row>
          {option('theme', '画面风格', { light: '清爽', dark: '夜幕', paper: '暖纸' })}
          {option('transition', '翻页效果', { fade: '淡入淡出', wipe: '横向擦除', cut: '直接切换' })}
          <Row title="每页时长">
            <div className="video-seconds">
              <input
                type="range"
                disabled={busy}
                min={2}
                max={30}
                value={options.seconds}
                aria-label="每页时长"
                onChange={(ev) => update({ seconds: Number(ev.target.value) })}
              />
              <span>{options.seconds} 秒</span>
            </div>
          </Row>
          {desktopApp && (
            <>
              <div className="video-divider" />
              {option('voice', '配音内容', { silent: '静音', points: '朗读标题和要点', notes: '朗读讲者备注' })}
              {voice && (
                <>
                  {option(
                    'speaker',
                    '系统语音',
                    windowsApp
                      ? { Tingting: '中文 · 系统语音', Samantha: '英文 · 系统语音' }
                      : { Tingting: '中文 · 婷婷', Samantha: '英文 · Samantha' },
                  )}
                  <Row title="朗读速度">
                    <select
                      aria-label="朗读速度"
                      disabled={busy}
                      value={options.speed}
                      onChange={(ev) => update({ speed: Number(ev.target.value) })}
                    >
                      <option value={145}>舒缓</option>
                      <option value={180}>标准</option>
                      <option value={220}>轻快</option>
                    </select>
                  </Row>
                  <small>
                    {options.voice === 'notes' ? '备注会进入音轨，缺少备注的页面朗读标题与要点。' : ''}
                    配音在本机完成。{windowsApp ? '未安装相应语音时，使用 Windows 默认语音。' : ''}
                  </small>
                </>
              )}
            </>
          )}
          {slides.length > maxVideoPages && <small>每次最多 {maxVideoPages} 页，请分段导出。</small>}
        </section>
      </div>
      <footer>
        {progress ? (
          <div className="video-status" role="status">
            <LoaderCircle size={16} className="spin" />
            {progress.text}
            <progress max={1} value={progress.value} />
          </div>
        ) : (
          <div className="video-status">
            {error || plan.error || !format ? (
              <span role="alert" className="danger">
                {error || plan.error || '当前浏览器不支持视频录制。'}
              </span>
            ) : result ? (
              <span title={result.movie.name}>
                已导出 {result.movie.name}　{videoClock((result.movie.times.at(-1)?.end ?? 0) / 1000)}
              </span>
            ) : (
              <span>
                {count} 页　·　{voice ? '至少 ' : ''}
                {videoClock(plan.duration ?? 0)}　·　{format.ext.toUpperCase()}
              </span>
            )}
          </div>
        )}
        {result && (
          <Button
            className="outline"
            disabled={busy}
            icon={Subtitles}
            data-video-srt
            size={16}
            onClick={() => void subtitles()}
          >
            导出字幕
          </Button>
        )}
        {busy ? (
          <Button className="outline" data-video-stop onClick={stop}>
            停止导出
          </Button>
        ) : (
          <Button
            icon={FileVideo}
            className="primary"
            data-video-save
            disabled={!format || !plan.frames || !!previewError}
            onClick={() => void save()}
          >
            导出{format ? ' ' + format.ext.toUpperCase() : '视频'}
          </Button>
        )}
      </footer>
    </Dialog>
  )
}
