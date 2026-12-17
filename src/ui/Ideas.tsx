import { useEffect, useRef, useState } from 'react'
import { Check, CornerDownLeft, Lightbulb, Play, Pause, RotateCcw, Timer, Trash2, Sparkles } from 'lucide-react'
import { editor as e, useSession, getSheet, lookup } from '../core/editor'
import { collectIdeas, gatherIdeas, inbox, paper, pinIdeas } from '../core/ideas'
import { removeTopics } from '../core/tree'
import { color } from '../core/design'
import { layout } from '../view/layout'
import { Button, Dialog } from './common'

function Countdown() {
  const [minutes, setMinutes] = useState(5)
  const [seconds, setSeconds] = useState(minutes * 60)
  const [until, setUntil] = useState(0)
  useEffect(() => {
    if (!until) return
    const timer = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((until - Date.now()) / 1000))
      setSeconds(remaining)
      if (!remaining) {
        e.notify('头脑风暴时间到，仍可继续记录。')
        setUntil(0)
      }
    }, 200)
    return () => clearInterval(timer)
  }, [until])
  return (
    <div className="brain-clock">
      <Timer size={16} />
      <select
        aria-label="计时时间"
        value={minutes}
        onChange={(ev) => {
          setMinutes(+ev.target.value)
          setSeconds(+ev.target.value * 60)
          setUntil(0)
        }}
      >
        {[1, 3, 5, 10, 15, 20, 30].map((n) => (
          <option key={n} value={n}>
            {n} 分钟
          </option>
        ))}
      </select>
      <b className={seconds <= 15 ? 'danger' : ''}>
        {String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}
      </b>
      <Button
        size={15}
        icon={until ? Pause : Play}
        tip={until ? '暂停计时' : '开始计时'}
        onClick={() => {
          const duration = seconds || minutes * 60
          setSeconds(duration)
          setUntil(until ? 0 : Date.now() + duration * 1000)
        }}
      />
      <Button
        size={15}
        icon={RotateCcw}
        tip="重置计时"
        onClick={() => {
          setUntil(0)
          setSeconds(minutes * 60)
        }}
      />
    </div>
  )
}
export function IdeasDialog() {
  const s = useSession(),
    sheet = getSheet(s),
    cards = inbox(sheet),
    index = lookup(sheet.rootTopic)
  const [text, setText] = useState(''),
    [hue, setHue] = useState(0)
  const [chosen, setChosen] = useState<string[]>([])
  const [target, setTarget] = useState(
    e.index.get(e.node.id)?.group === 'attached' ? e.node.id : sheet.rootTopic.id,
  )
  const [group, setGroup] = useState('')
  const [confirm, setConfirm] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const ids = cards.map((n) => n.id).filter((k) => chosen.includes(k))
  const all = ids.length === cards.length
  const destinations = [...index.values()].filter(
    (n) => n.group === 'root' || (n.group === 'attached' && n.depth <= 5),
  )
  const dest = destinations.some((n) => n.node.id === target) ? target : sheet.rootTopic.id
  const capture = () => {
    if (!text.trim() || s.readonly) return
    try {
      const nodes = collectIdeas(text, s.sessionName ?? '', hue)
      const bounds = layout(sheet).bounds
      const x = Math.round(bounds.x + bounds.w + 195),
        y = Math.round(bounds.y + 50)
      if (
        e.change(
          (sheet) => {
            pinIdeas(sheet, nodes, x, y)
          },
          { fit: true },
        )
      ) {
        setText('')
        setHue((hue + nodes.length) % paper.length)
        setConfirm(false)
        input.current?.focus()
        return true
      }
    } catch (error) {
      e.error(error)
    }
  }
  const collect = () => {
    if (!ids.length) return
    if (e.change((sheet) => gatherIdeas(sheet, ids, dest, group), { ids: [dest], fit: true })) {
      setGroup('')
      setChosen([])
      setConfirm(false)
      e.notify('已归入 ' + ids.length + ' 条想法')
    } else e.notify('目标已变化，请重新选择。', true)
  }
  const remove = () => {
    if (!confirm) {
      setConfirm(true)
      return
    }
    e.change(
      (sheet) => {
        removeTopics(sheet, ids)
      },
      { fit: true },
    )
    setChosen([])
    setConfirm(false)
  }
  function done() {
    if (text.trim() && !s.readonly && !capture()) return
    e.show(null)
    e.patch({ focus: undefined, view: 'map', reveal: { kind: 'fit' } })
  }
  return (
    <Dialog width={810} title="头脑风暴" className="idea-dialog">
      <div className="dialog-body">
        <div className="row brainstorm-head">
          <h3>
            <Lightbulb size={17} />
            {sheet.rootTopic.title || sheet.title}
          </h3>
          <Countdown />
        </div>
        {!s.readonly && (
          <div className="capture-idea">
            <textarea
              maxLength={20000}
              aria-label="记录想法"
              ref={input}
              autoFocus
              rows={2}
              value={text}
              onChange={(ev) => setText(ev.target.value)}
              placeholder="每行一个想法，回车收集，Shift + Enter 换行。也可以粘贴多条文字。"
              onKeyDown={(ev) => {
                if (ev.key === 'Enter' && !ev.shiftKey && !ev.nativeEvent.isComposing) {
                  ev.preventDefault()
                  capture()
                }
              }}
            />
            <Button className="primary" icon={CornerDownLeft} disabled={!text.trim()} onClick={capture}>
              收集
            </Button>
          </div>
        )}
        <div className="row">
          <h3>待整理想法 · {cards.length}</h3>
          {!s.readonly && (
            <Button
              icon={Sparkles}
              size={15}
              className="outline"
              disabled={!!text.trim()}
              tip={
                text.trim() ? '请先收集正在输入的想法' : ids.length ? '从所选便签继续发散' : '围绕中心主题提出想法'
              }
              onClick={() => {
                e.select(ids.length ? ids : [sheet.rootTopic.id])
                e.ai('ideas', { cards: true })
              }}
            >
              AI 发散{ids.length ? ' · ' + ids.length + ' 项' : ''}
            </Button>
          )}
          {!!cards.length && !s.readonly && (
            <div className="row">
              <button
                className="text-btn"
                onClick={() => {
                  setChosen(all ? [] : cards.map((t) => t.id))
                  setConfirm(false)
                }}
              >
                {all ? '取消全选' : '全部选中'}
              </button>
              <Button
                size={15}
                icon={Trash2}
                disabled={!ids.length}
                className={confirm ? 'danger' : ''}
                onClick={remove}
              >
                {confirm ? '确认删除' : '删除'}
              </Button>
            </div>
          )}
        </div>
        <div className="idea-board">
          {!cards.length && (
            <p>
              收集的想法会以便签形式出现在这里和画布上。
              {s.sessionName ? '当前房间的成员可以一起收集和整理。' : '可从「实时协作」邀请其他人共同记录。'}
            </p>
          )}
          {cards.map((card, i) => {
            const selected = ids.includes(card.id)
            return (
              <button
                key={card.id}
                disabled={s.readonly}
                aria-pressed={selected}
                style={{ background: color(card.style?.properties?.['svg:fill'], paper[i % paper.length]) }}
                onClick={() => {
                  setConfirm(false)
                  setChosen(selected ? ids.filter((k) => k !== card.id) : [...ids, card.id])
                }}
              >
                <span>{card.title}</span>
                <small>{card.zt?.idea?.author}</small>
                {selected && (
                  <i>
                    <Check size={12} />
                  </i>
                )}
              </button>
            )
          })}
        </div>
        {!!cards.length && !s.readonly && (
          <>
            <div className="ideas-target">
              <label className="stack">
                归入主题
                <select aria-label="归入主题" value={dest} onChange={(ev) => setTarget(ev.target.value)}>
                  {destinations.map(({ node, depth }) => (
                    <option key={node.id} value={node.id}>
                      {'　'.repeat(depth) + node.title.slice(0, 50)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="stack">
                新建分组（可选）
                <input
                  aria-label="新建分组"
                  placeholder="如 设计建议"
                  maxLength={80}
                  value={group}
                  onChange={(ev) => setGroup(ev.target.value)}
                />
              </label>
              <Button className="primary" disabled={!ids.length} onClick={collect}>
                {ids.length ? '归入 ' + ids.length + ' 条想法' : '归类想法'}
              </Button>
            </div>
            <small>
              点击便签多选。未归类的想法会保留为自由主题，也可在画布上拖动归类。计时器只在此窗口内运行。
            </small>
          </>
        )}
      </div>
      <footer className="dialog-actions">
        <Button className="outline" onClick={done}>
          {text.trim() ? '收集并返回画布' : '返回画布'}
        </Button>
      </footer>
    </Dialog>
  )
}
