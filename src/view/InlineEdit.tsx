import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { editor as e, type Session } from '../core/editor'
import { type Topic } from '../core/model'
import type { TopicBox } from './measure'

export function InlineEdit({
  editing,
  node,
  box,
  transform,
}: {
  editing: NonNullable<Session['editing']>
  node: Topic
  box?: TopicBox
  transform?: string
}) {
  const input = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(editing.replace ?? node.title)
  const composing = useRef(false)
  useLayoutEffect(() => {
    const el = input.current!
    el.focus({ preventScroll: true })
    if (editing.replace === undefined) el.select()
    else el.setSelectionRange(el.value.length, el.value.length)
  }, [editing])
  useLayoutEffect(() => {
    const el = input.current!
    el.style.height = '0'
    el.style.height = Math.min(el.scrollHeight + 4, 400) + 'px'
  }, [text])
  const style: CSSProperties = box
    ? {
        position: 'absolute',
        top: 0,
        left: 0,
        transform,
        transformOrigin: '0 0',
        zIndex: 8,
        fontSize: box.look.size,
        fontFamily: box.look.font,
        fontWeight: box.look.fontWeight,
        fontStyle: box.look.italic ? 'italic' : 'normal',
        textAlign: box.look.align,
        lineHeight: box.lineHeight + 'px',
        width: Math.max(110, Math.min(460, Math.max(box.textWidth + 34, text.length * box.look.size + 38))),
        maxWidth: Math.max(140, (node.customWidth ?? (box.depth === 0 ? 320 : box.depth === 1 ? 245 : 222)) + 32),
      }
    : {}
  return (
    <textarea
      ref={input}
      aria-label="编辑主题"
      className={'inline-edit ' + (box ? 'map-inline' : 'row-inline')}
      rows={1}
      style={style}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onCompositionStart={() => {
        composing.current = true
      }}
      onCompositionEnd={() => {
        composing.current = false
      }}
      onBlur={(ev) => {
        if (e.get().editing === editing) e.endEdit(ev.currentTarget.value)
      }}
      onPointerDown={(ev) => ev.stopPropagation()}
      onDoubleClick={(ev) => ev.stopPropagation()}
      onKeyDown={(ev) => {
        if (composing.current || ev.nativeEvent.isComposing || ev.keyCode === 229) return
        if (ev.key === 'Escape') {
          ev.preventDefault()
          e.endEdit()
        } else if (ev.key === 'Enter' && !ev.shiftKey && !ev.altKey) {
          ev.preventDefault()
          e.endEdit(ev.currentTarget.value)
          if (e.get().view === 'outline') e.add('sibling')
        } else if (ev.key === 'Tab') {
          ev.preventDefault()
          e.endEdit(ev.currentTarget.value)
          if (e.get().view === 'outline') e.reorder(ev.shiftKey ? 'outdent' : 'indent')
          else e.add(ev.shiftKey ? 'sibling' : 'child')
        }
      }}
    />
  )
}
