import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Fullscreen,
  FileVideo,
  List,
  Minimize,
  NotepadText,
  Pause,
  Play,
  X,
} from 'lucide-react'
import { editor as e, getSheet, useSession } from '../core/editor'
import { slidesFor, brief } from '../core/pitch'
import { clamp } from '../core/model'
import { imageURL } from '../io/assets'
import { exportFile } from '../io/files'
import { Button } from '../ui/common'
import { VideoDialog } from '../ui/VideoDialog'
import { mapVideo } from '../core/video'
import { Marker, topicIcons } from './Drawing'
import { macApp, native } from '../io/bridge'

const fmt = (n: number) => String(n).padStart(2, '0')
export function Presentation() {
  const s = useSession(),
    sheet = getSheet(s)
  const slides = useMemo(() => slidesFor(sheet), [sheet])
  const [page, go] = useState(0)
  const [movie, openVideo] = useState(false)
  const [list, setList] = useState(false)
  const [notes, showNotes] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [full, setFull] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const started = useRef(Date.now())
  const container = useRef<HTMLDivElement>(null)
  const index = clamp(page, 0, slides.length - 1),
    slide = slides[index],
    node = slide.topic
  const picture = node.image && imageURL(node.image.src, s.doc.assets)
  const Icon = node.zt?.icon && Object.hasOwn(topicIcons, node.zt.icon) ? topicIcons[node.zt.icon] : undefined
  const move = useCallback((step: number) => go((i) => clamp(i + step, 0, slides.length - 1)), [slides.length])
  const exit = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen()
    if (full && macApp) void native('fullScreen').catch(e.error)
    e.patch({ presenting: false })
  }, [full])
  const toggleFull = useCallback(async () => {
    try {
      if (macApp) {
        await native('fullScreen')
        setFull(!full)
      } else if (document.fullscreenElement) await document.exitFullscreen()
      else await container.current?.requestFullscreen()
    } catch {
      e.notify('当前窗口不支持全屏。')
    }
  }, [full])
  useEffect(() => {
    const token = setInterval(() => setSeconds(Math.floor((Date.now() - started.current) / 1000)), 1000)
    const update = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', update)
    container.current?.focus()
    return () => {
      clearInterval(token)
      document.removeEventListener('fullscreenchange', update)
    }
  }, [])
  useEffect(() => {
    if (movie) return
    function key(ev: KeyboardEvent) {
      if (ev.metaKey || ev.ctrlKey) return
      switch (ev.key.toLowerCase()) {
        case 'escape':
          exit()
          break
        case 'arrowdown':
        case 'arrowright':
        case 'pagedown':
        case ' ':
        case 'enter':
          move(1)
          break
        case 'arrowup':
        case 'arrowleft':
        case 'pageup':
          move(-1)
          break
        case 'home':
          go(0)
          break
        case 'end':
          go(slides.length - 1)
          break
        case 'f':
          void toggleFull()
          break
        case 'n':
          showNotes((v) => !v)
          break
        default:
          return
      }
      ev.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [move, exit, toggleFull, slides.length, movie])
  useEffect(() => {
    if (!playing) return
    if (index >= slides.length - 1) {
      setPlaying(false)
      return
    }
    const timer = setTimeout(() => move(1), 8000)
    return () => clearTimeout(timer)
  }, [playing, index, move, slides.length])
  const download = async () => {
    try {
      await exportFile({ format: 'pptx', scope: 'sheet', scale: 1, padding: 0, transparent: false })
    } catch (error) {
      e.error(error)
    }
  }
  return (
    <section className="pitch" ref={container} tabIndex={-1} aria-label="导图演示" role="dialog">
      <header>
        <div>
          <Button icon={List} tip="演示目录" active={list} onClick={() => setList(!list)} />
          <span>{sheet.title}</span>
        </div>
        <div>
          <span>
            {fmt(Math.floor(seconds / 60))}:{fmt(seconds % 60)}
          </span>
          <Button
            icon={FileVideo}
            data-pitch-video
            tip="导出演示视频"
            onClick={() => {
              setPlaying(false)
              if (document.fullscreenElement && !macApp)
                void document
                  .exitFullscreen()
                  .then(() => openVideo(true))
                  .catch(e.error)
              else openVideo(true)
            }}
          />
          <Button icon={Download} tip="导出 PowerPoint" onClick={() => void download()} />
          <Button icon={full ? Minimize : Fullscreen} tip="切换全屏" onClick={() => void toggleFull()} />
          <Button icon={X} tip="结束演示" onClick={exit} />
        </div>
      </header>
      <div className="pitch-main">
        {list && (
          <nav>
            {slides.map((v, i) => (
              <button
                key={i}
                className={index === i ? 'active' : ''}
                onClick={() => {
                  go(i)
                  setList(false)
                }}
              >
                <small>{fmt(i + 1)}</small>
                <span>
                  {v.topic.title}
                  {v.part > 1 ? ' (' + v.part + ')' : ''}
                </span>
              </button>
            ))}
          </nav>
        )}
        <div className="pitch-canvas">
          <article
            key={node.id + slide.part}
            style={{ '--tint-color': slide.tint } as CSSProperties}
            onClick={() => move(1)}
          >
            <div className="pitch-path">{[sheet.title, ...slide.path].join('　/　')}</div>
            <h1>
              {Icon && <Icon size="1em" />}
              {node.title}
              {slide.part > 1 ? ' (' + slide.part + ')' : ''}
            </h1>
            <div className={'pitch-content' + (picture ? ' has-image' : '')}>
              <div className={'bullet-list' + (slide.bullets.length > 3 && !picture ? ' columns' : '')}>
                {slide.bullets.map((t, i) => {
                  const child = slides.findIndex((v) => v.topic.id === t.id)
                  return (
                    <button
                      key={t.id}
                      className="pitch-bullet"
                      onClick={(ev) => {
                        if (child >= 0) {
                          ev.stopPropagation()
                          go(child)
                        }
                      }}
                    >
                      <i>{fmt((slide.part - 1) * 6 + i + 1)}</i>
                      <div>
                        <b>
                          {t.title}
                          {t.markers?.slice(0, 2).map((m, k) => (
                            <Marker key={k} name={m.markerId} />
                          ))}
                        </b>
                        {brief(t) && <p>{brief(t)}</p>}
                      </div>
                    </button>
                  )
                })}
                {!slide.bullets.length && <p className="pitch-copy">{slide.notes || node.labels?.join(' · ')}</p>}
              </div>
              {picture && <img alt={node.title} src={picture} />}
            </div>
            <div className="pitch-progress">
              <span style={{ width: ((index + 1) / slides.length) * 100 + '%' }} />
            </div>
          </article>
        </div>
        {notes && (
          <aside>
            <h3>讲者备注</h3>
            <p>{slide.notes || '这一页还没有备注。'}</p>
          </aside>
        )}
      </div>
      <footer>
        <div className="pitch-buttons">
          <Button icon={ChevronLeft} tip="上一页" disabled={!index} onClick={() => move(-1)} />
          <span>
            {index + 1} / {slides.length}
          </span>
          <Button
            icon={ChevronRight}
            tip="下一页"
            disabled={index === slides.length - 1}
            onClick={() => move(1)}
          />
        </div>
        <div>
          <Button
            icon={playing ? Pause : Play}
            tip={playing ? '暂停' : '自动播放'}
            active={playing}
            onClick={() => {
              if (index === slides.length - 1) go(0)
              setPlaying(!playing)
            }}
          />
          <Button icon={NotepadText} tip="讲者备注" active={notes} onClick={() => showNotes(!notes)} />
        </div>
      </footer>
      {movie && (
        <VideoDialog
          source={mapVideo([sheet], sheet.title)}
          assets={s.doc.assets}
          close={() => openVideo(false)}
        />
      )}
    </section>
  )
}
