import { useState } from 'react'
import { ChevronLeft, ChevronRight, FileText, Presentation, FileVideo } from 'lucide-react'
import {
  type Paragraph,
  type ScriptPage,
  paragraphs,
  pieces,
  readScript,
  scriptSlides,
  pointSize,
  titleSize,
} from '../core/manuscript'
import { editor } from '../core/editor'
import { download } from '../io/bridge'
import { manuscriptWord } from '../io/docx'
import { scriptPowerpoint } from '../io/pptx'
import { Button } from './common'
import { VideoDialog } from './VideoDialog'
import { scriptVideo } from '../core/video'

export function writingView(text: string, title: string, speech: boolean) {
  try {
    const script = speech ? readScript(text, title) : undefined
    const pages = script ? scriptSlides(script) : undefined
    return { pages, script, paragraphs: script ? [] : paragraphs(text) }
  } catch (error) {
    return { error: error instanceof Error ? error.message : '无法排版，请检查内容。' }
  }
}
type Writing = ReturnType<typeof writingView>
function Line({ block }: { block: Paragraph }) {
  if (block.kind === 'code') return <pre>{block.text}</pre>
  const text = pieces(block.text).map((p, i) =>
    p.strong ? <strong key={i}>{p.text}</strong> : p.code ? <code key={i}>{p.text}</code> : p.text,
  )
  if (block.kind === 'heading')
    return (
      <div role="heading" aria-level={block.level}>
        {text}
      </div>
    )
  if (block.kind === 'quote') return <blockquote>{text}</blockquote>
  if (block.kind === 'item')
    return (
      <div className="ai-paper-item" style={{ paddingLeft: block.level - 1 + 'em' }}>
        <span>{block.prefix}</span>
        <div>{text}</div>
      </div>
    )
  return <p>{text}</p>
}
function Slides({ title, pages }: { title: string; pages: ScriptPage[] }) {
  const [position, go] = useState(0)
  const index = Math.min(position, pages.length - 1)
  const p = pages[index]
  return (
    <div className="ai-slides">
      <div className="ai-slide">
        <div className="ai-slide-head">
          <strong>{title}</strong>
          <span>
            {String(index + 1).padStart(2, '0')}　/　{String(pages.length).padStart(2, '0')}
          </span>
        </div>
        <div className="ai-slide-track">
          <div style={{ width: ((index + 1) / pages.length) * 100 + '%' }} />
        </div>
        <h3
          style={{ fontSize: titleSize(p.title) / 9.6 + 'cqw', ...(!p.points.length ? { marginTop: '12%' } : {}) }}
        >
          {p.title}
        </h3>
        <div className="ai-slide-points">
          {p.points.map((point, i) => (
            <div key={i}>
              <b>{String(i + 1).padStart(2, '0')}</b>
              <span style={{ fontSize: pointSize(point) / 9.6 + 'cqw' }}>{point}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="ai-slide-nav">
        <Button icon={ChevronLeft} disabled={index === 0} onClick={() => go(index - 1)} tip="上一页讲稿" />
        <span>
          {index + 1} / {pages.length}
        </span>
        <Button
          icon={ChevronRight}
          disabled={index >= pages.length - 1}
          onClick={() => go(index + 1)}
          tip="下一页讲稿"
        />
      </div>
      <div className="ai-speaker">
        <b>演讲者备注</b>
        <p>{p.notes || '本页没有讲解。可在「编辑」里用 > 开头的行补充。'}</p>
      </div>
    </div>
  )
}
export function WritingPreview({ value }: { value: Writing }) {
  if (value.error) return <p className="ai-notice">{value.error}</p>
  if (value.script && value.pages) return <Slides title={value.script.title} pages={value.pages} />
  return (
    <div className="ai-paper">
      {value.paragraphs?.map((block, i) => (
        <Line key={i} block={block} />
      ))}
    </div>
  )
}
export function WritingActions({ value, text, title }: { value: Writing; text: string; title: string }) {
  const [busy, working] = useState(false)
  const [movie, openVideo] = useState(false)
  const stem = Array.from(
    value.script?.title || value.paragraphs?.find((p) => p.kind === 'heading')?.text || title || 'AI 结果',
  )
    .slice(0, 55)
    .join('')
  async function save(slides: boolean) {
    if (busy) return
    working(true)
    try {
      const data = slides && value.script ? await scriptPowerpoint(value.script) : manuscriptWord(text)
      const mime =
        'application/vnd.openxmlformats-officedocument.' +
        (slides ? 'presentationml.presentation' : 'wordprocessingml.document')
      const result = await download(stem + (slides ? '.pptx' : '.docx'), data, mime)
      if (result) editor.notify('已导出 ' + result.name)
    } catch (error) {
      editor.error(error)
    } finally {
      working(false)
    }
  }
  return (
    <div className="ai-writing-actions">
      {value.script && value.pages && (
        <Button
          icon={FileVideo}
          size={15}
          className="outline"
          data-script-video
          disabled={busy}
          onClick={() => openVideo(true)}
        >
          演示视频
        </Button>
      )}
      {movie && value.pages && (
        <VideoDialog source={scriptVideo(value.pages, stem)} assets={{}} close={() => openVideo(false)} />
      )}

      {value.script && (
        <Button className="outline" size={15} icon={Presentation} disabled={busy} onClick={() => void save(true)}>
          导出 PowerPoint
        </Button>
      )}
      <Button
        className="outline"
        size={15}
        icon={FileText}
        disabled={busy || !text.trim()}
        onClick={() => void save(false)}
      >
        导出 Word
      </Button>
    </div>
  )
}
