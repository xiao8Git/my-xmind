import { useRef, useState } from 'react'
import { Bold, Italic, Underline, Strikethrough, RemoveFormatting } from 'lucide-react'
import { editor as e } from '../core/editor'
import {
  type Run,
  reviseRuns,
  runCss,
  runStyle,
  formatRuns,
  plainRuns,
  styled,
  titleRuns,
  richNote,
  noteRuns,
  sliceRuns,
} from '../core/rich'
import { Button, Dialog, DialogButtons } from './common'
import { setTitle } from '../core/model'
import { palette } from '../core/design'

export function RichTextDialog({ note = false }: { note?: boolean }) {
  const topic = e.node
  const [runs, setRuns] = useState<Run[]>(() =>
    note ? noteRuns(topic) : titleRuns(topic.title, topic.attributedTitle),
  )
  const [selection, setSelection] = useState([0, 0])
  const field = useRef<HTMLTextAreaElement>(null)
  const text = plainRuns(runs)
  const range = selection[0] === selection[1] ? [0, text.length] : selection
  const current = runStyle(sliceRuns(runs, range[0], range[1])[0] ?? { text: '' })
  const bold = current.weight === 'bold' || Number(current.weight) >= 600
  const underline = !!current.decoration?.includes('underline'),
    strike = !!current.decoration?.includes('line-through')
  function patch(value: Record<string, string | undefined> | null) {
    if (!text) return
    setRuns(formatRuns(runs, range[0], range[1], value))
    field.current?.focus({ preventScroll: true })
    field.current?.setSelectionRange(range[0], range[1])
  }
  function decoration(u: boolean, s: boolean) {
    patch({
      'fo:text-decoration': [u ? 'underline' : '', s ? 'line-through' : ''].filter(Boolean).join(' ') || 'none',
    })
  }
  function save() {
    e.update(
      (node) => {
        if (note) {
          if (text.trim()) node.notes = richNote(runs)
          else delete node.notes
        } else {
          setTitle(node, text)
          if (styled(runs)) node.attributedTitle = runs
          else delete node.attributedTitle
        }
      },
      [topic.id],
    )
    e.show(null)
  }
  return (
    <Dialog width={560} title={note ? '编辑富文本备注' : '编辑富文本标题'}>
      <div className="dialog-body">
        <p>选中文字后修改格式。未选中时将应用到全部文字。</p>
        <div className="run-tools">
          <Button
            tip="选区加粗"
            icon={Bold}
            active={bold}
            onClick={() => patch({ 'fo:font-weight': bold ? 'normal' : 'bold' })}
          />
          <Button
            tip="选区斜体"
            icon={Italic}
            active={current.italic}
            onClick={() => patch({ 'fo:font-style': current.italic ? 'normal' : 'italic' })}
          />
          <Button
            tip="选区下划线"
            icon={Underline}
            active={underline}
            onClick={() => decoration(!underline, strike)}
          />
          <Button
            tip="选区删除线"
            icon={Strikethrough}
            active={strike}
            onClick={() => decoration(underline, !strike)}
          />
          <select
            aria-label="选区字号"
            value={current.size ?? ''}
            onChange={(ev) => patch({ 'fo:font-size': ev.target.value ? ev.target.value + 'pt' : undefined })}
          >
            <option value="">默认字号</option>
            {[10, 12, 13, 14, 15, 16, 18, 20, 22, 24, 26, 28, 32, 36, 48, 60].map((n) => (
              <option key={n} value={n}>
                {n} pt
              </option>
            ))}
          </select>
          <input
            type="color"
            aria-label="选区颜色"
            value={current.color?.slice(0, 7) ?? '#243451'}
            onChange={(ev) => patch({ 'fo:color': ev.target.value })}
          />
          <Button tip="清除选区格式" icon={RemoveFormatting} onClick={() => patch(null)} />
        </div>
        <div className="run-colors">
          {palette.map((c) => (
            <button
              key={c}
              title={c}
              aria-label={'设为 ' + c}
              style={{ background: c }}
              onClick={() => patch({ 'fo:color': c })}
            />
          ))}
        </div>
        <textarea
          aria-label={note ? '编辑备注文字' : '编辑标题文字'}
          ref={field}
          rows={note ? 7 : 4}
          autoFocus
          value={text}
          onChange={(ev) => setRuns(reviseRuns(runs, ev.target.value))}
          onSelect={(ev) => setSelection([ev.currentTarget.selectionStart, ev.currentTarget.selectionEnd])}
          onKeyDown={(ev) => {
            if (!(ev.metaKey || ev.ctrlKey) || ev.nativeEvent.isComposing) return
            if (ev.key === 'Enter') {
              ev.preventDefault()
              save()
            }
            const k = ev.key.toLowerCase()
            if (k === 'b') {
              ev.preventDefault()
              patch({ 'fo:font-weight': bold ? 'normal' : 'bold' })
            }
            if (k === 'i') {
              ev.preventDefault()
              patch({ 'fo:font-style': current.italic ? 'normal' : 'italic' })
            }
            if (k === 'u') {
              ev.preventDefault()
              decoration(!underline, strike)
            }
          }}
        />
        <h3>预览</h3>
        <div className="run-preview">
          {runs.map((run, i) => (
            <span key={i} style={runCss(run)}>
              {run.text}
            </span>
          ))}
        </div>
        {note && <small>保存时保留文字排版。导入的表格、嵌入内容等复杂备注会转换为文本。</small>}
      </div>
      <DialogButtons ok="保存修改" disabled={!note && !text.trim()} onClick={save} />
    </Dialog>
  )
}
