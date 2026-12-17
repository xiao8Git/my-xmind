import { useEffect, useRef, useState, useMemo } from 'react'
import {
  FileUp,
  Link2,
  LockKeyhole,
  Network,
  Sparkles,
  Subtitles,
  CircleStop,
  Clock3,
  LoaderCircle,
} from 'lucide-react'
import { Button, Dialog } from './common'
import { cueClock, cueOutline, transcript, readCues, videoAddress, videoMarkdown } from '../core/captions'
import { analyzeVideo, defaultVideoModel, captionRequests, summarizeCaptions } from '../io/youtube'
import type { ModelConfig } from '../io/ai'
import { decode } from '../io/archive'
import './video-input.css'

export type ClipDraft = { outline: string; transcript: string; address?: string; ai: boolean }
const errorText = (error: unknown) => (error instanceof Error ? error.message : '请检查输入内容。')
export function VideoInput({
  initial,
  initialText,
  config,
  service,
  close,
  preview,
}: {
  initial: string
  initialText: string
  config: ModelConfig
  service: string
  close: () => void
  preview: (draft: ClipDraft) => void
}) {
  const [online, setOnline] = useState(!!initial && !initialText)
  const [address, link] = useState(initial)
  const [text, set] = useState(initialText)
  const [title, rename] = useState('')
  const [request, ask] = useState('')
  const [interval, adjust] = useState(0)
  const [model, select] = useState(defaultVideoModel)
  const [key, auth] = useState('')
  const [error, fail] = useState('')
  const [status, report] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const job = useRef<AbortController | null>(null)
  const busy = !!status
  useEffect(() => () => job.current?.abort(), [])
  const url = useMemo(() => {
    if (!address.trim()) return {}
    try {
      return { value: videoAddress(address) }
    } catch (err) {
      return { error: errorText(err) }
    }
  }, [address])
  const source = useMemo(() => {
    if (online || !text.trim()) return {}
    try {
      return { cues: readCues(text) }
    } catch (err) {
      return { error: errorText(err) }
    }
  }, [text, online])
  const cues = source.cues
  const canAI = config.engine !== 'local'
  const analysis = useMemo(() => {
    if (!cues || !canAI) return {}
    try {
      return { count: captionRequests(cues, config.engine, request).length }
    } catch (err) {
      return { error: errorText(err) }
    }
  }, [cues, config.engine, request, canAI])
  const enter = (remote: boolean) => {
    if (!busy) {
      setOnline(remote)
      fail('')
    }
  }
  const file = async (data: File) => {
    if (job.current) return
    fail('')
    try {
      if (data.size > 2_000_000) throw new Error('请选择 2 MB 内的 SRT、VTT 或文本字幕。')
      const content = decode(new Uint8Array(await data.arrayBuffer()))
      readCues(content)
      set(content)
    } catch (error) {
      fail(errorText(error))
    }
  }
  async function generate(ai: boolean) {
    if (job.current || url.error) return
    const ac = new AbortController()
    job.current = ac
    report(online ? '正在分析公开视频' : '正在读取字幕')
    fail('')
    try {
      let outline = ''
      if (online) {
        if (!ai || !url.value) throw new Error('请先填写单个公开视频的地址。')
        outline = await analyzeVideo({ address: url.value, model, key, instruction: request }, ac.signal)
      } else {
        if (!cues) throw new Error('请先填写字幕。')
        outline = ai
          ? await summarizeCaptions(cues, request, config, ac.signal, report)
          : videoMarkdown(cueOutline(cues, title, interval))
      }
      if (ac.signal.aborted) return
      if (title.trim())
        outline = '# ' + title.trim().replace(/[\r\n\t]+/g, ' ') + outline.slice(outline.indexOf('\n'))
      preview({ outline, address: url.value, transcript: online || !cues ? '' : transcript(cues), ai })
    } catch (error) {
      fail(ac.signal.aborted ? '已停止，导图未改动。' : errorText(error))
    } finally {
      job.current = null
      report('')
    }
  }
  function cancel() {
    if (job.current) job.current.abort()
    else close()
  }
  const blocked = busy || !!url.error
  return (
    <Dialog title="视频转导图" width={638} className="video-source" close={cancel}>
      <section>
        <div className="clip-tabs" role="group" aria-label="视频来源">
          <Button icon={Subtitles} active={!online} disabled={busy} onClick={() => enter(false)}>
            已有字幕
          </Button>
          <Button icon={Link2} active={online} disabled={busy} onClick={() => enter(true)} data-clip-link>
            公开视频链接
          </Button>
        </div>
        <label>
          YouTube 视频地址{!online && <small>可选 · 用于从章节跳回视频</small>}
          <input
            data-clip-url
            type="url"
            autoComplete="off"
            aria-label="YouTube 视频地址"
            placeholder="https://www.youtube.com/watch?v=…"
            value={address}
            maxLength={4096}
            disabled={busy}
            onChange={(ev) => {
              link(ev.target.value)
              fail('')
            }}
          />
        </label>
        {url.error ? (
          <small className="danger">{url.error}</small>
        ) : (
          url.value && <small className="clip-url">{url.value}</small>
        )}
        {online ? (
          <>
            <div className="clip-pair">
              <label>
                Gemini 模型
                <input
                  aria-label="Gemini 视频模型"
                  maxLength={120}
                  value={model}
                  onChange={(ev) => select(ev.target.value)}
                  disabled={busy}
                  spellCheck={false}
                />
              </label>
              <label>
                Gemini API 密钥
                <input
                  data-clip-key
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="Gemini 视频密钥"
                  type="password"
                  maxLength={4096}
                  placeholder="仅本窗口使用"
                  value={key}
                  disabled={busy}
                  onChange={(ev) => auth(ev.target.value)}
                />
              </label>
            </div>
            <div className="clip-disclosure">
              <LockKeyhole size={17} />
              <div>
                <b>由 Google Gemini 分析公开视频，可能收费</b>
                <p>
                  点击发送后，只提交去除跟踪参数的视频地址、分析指令和下方要求。不会附带当前导图、字幕或对话。密钥不会写入文件。仅适用于可公开访问的视频。
                </p>
                <small>generativelanguage.googleapis.com</small>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="clip-captions">
              <div>
                <b>带时间点的字幕</b>
                <input
                  type="file"
                  hidden
                  ref={field}
                  accept=".srt,.vtt,.txt"
                  data-clip-file
                  onChange={(ev) => {
                    const item = ev.target.files?.[0]
                    ev.target.value = ''
                    if (item) void file(item)
                  }}
                />
                <Button
                  icon={FileUp}
                  size={15}
                  className="outline"
                  disabled={busy}
                  onClick={() => field.current?.click()}
                >
                  导入字幕
                </Button>
              </div>
              <textarea
                data-clip-text
                disabled={busy}
                rows={5}
                value={text}
                aria-label="带时间点的字幕"
                placeholder={'粘贴 SRT、WebVTT 或带时间点的文本\n00:00 课程介绍\n02:14 如何选择案例'}
                onChange={(ev) => {
                  set(ev.target.value)
                  fail('')
                }}
              />
              {source.error ? (
                <small className="danger">{source.error}</small>
              ) : (
                cues && (
                  <small>
                    {cues.length} 段 · {cueClock(cues[0].seconds)} 至 {cueClock(cues.at(-1)!.seconds)}
                  </small>
                )
              )}
            </div>
            <div className="clip-pair">
              <label>
                导图标题
                <input
                  aria-label="视频导图标题"
                  value={title}
                  onChange={(ev) => rename(ev.target.value)}
                  maxLength={90}
                  disabled={busy}
                  placeholder={canAI ? '可留空，由模型拟定' : '视频笔记'}
                />
              </label>
              <label>
                本机分段间隔
                <select
                  aria-label="分段间隔"
                  disabled={busy}
                  value={interval}
                  onChange={(ev) => adjust(Number(ev.target.value))}
                >
                  <option value={0}>自动</option>
                  {[30, 60, 120, 300, 600].map((n) => (
                    <option key={n} value={n}>
                      {n < 60 ? n + ' 秒' : n / 60 + ' 分钟'}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </>
        )}
        {(online || canAI) && (
          <label>
            AI 整理要求<small>可选</small>
            <textarea
              disabled={busy}
              rows={2}
              maxLength={1600}
              value={request}
              onChange={(ev) => ask(ev.target.value)}
              aria-label="视频整理要求"
              placeholder="例如，保留每个实验的结论和操作要点…"
            />
          </label>
        )}
        {!online && (
          <div className="clip-detail">
            <small>
              <Clock3 size={14} />
              按时间分段全程离线，每段选取最多 8 条字幕作为提纲。可在预览中保留完整字幕。
            </small>
            {canAI ? (
              <small>
                <Sparkles size={14} />
                AI 整理会提交字幕文字和整理要求，{service}
                {analysis.count ? ' · ' + analysis.count + ' 次请求' : ''}。
              </small>
            ) : (
              <small>要按内容提炼章节，请先在 AI 设置中选择语言模型。</small>
            )}
            {analysis.error && <small className="danger">{analysis.error}</small>}
          </div>
        )}
        {error && (
          <small className="danger" role="alert">
            {error}
          </small>
        )}
      </section>
      <footer>
        {busy ? (
          <>
            <span role="status">
              <LoaderCircle className="spin" size={16} />
              {status}
            </span>
            <Button icon={CircleStop} className="outline" onClick={cancel}>
              停止
            </Button>
          </>
        ) : (
          <>
            <Button onClick={close}>取消</Button>
            <span className="grow" />
            {!online && (
              <Button
                icon={Network}
                data-clip-local
                disabled={blocked || !cues}
                className={canAI ? 'outline' : 'primary'}
                onClick={() => void generate(false)}
              >
                按时间分段
              </Button>
            )}
            {(online || canAI) && (
              <Button
                icon={Sparkles}
                data-clip-analyze
                className="primary"
                disabled={
                  blocked || (online ? !url.value || !key.trim() || !model.trim() : !cues || !!analysis.error)
                }
                onClick={() => void generate(true)}
              >
                {online ? '发送给 Gemini 并预览' : 'AI 整理字幕'}
              </Button>
            )}
          </>
        )}
      </footer>
    </Dialog>
  )
}
