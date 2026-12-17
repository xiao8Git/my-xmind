import { useRef, useState } from 'react'
import { FilePlus, Layers3, LoaderCircle, Trash2 } from 'lucide-react'
import { type Doc, id } from '../core/model'
import { editor as e, lookup } from '../core/editor'
import { readDocument } from '../io/text'
import { fileAccept } from '../io/files'
import { FILE_LIMIT, MAX_RAW } from '../io/archive'
import { Button, Dialog, DialogButtons } from './common'

interface Source {
  key: string
  doc: Doc
  enabled: boolean[]
}
export function MergeDialog() {
  const [items, set] = useState<Source[]>([])
  const [asSheets, mode] = useState(true)
  const input = useRef<HTMLInputElement>(null)
  const [busy, loading] = useState(false)
  const count = items.reduce((n, item) => n + item.enabled.filter(Boolean).length, 0)
  const add = async (files: File[]) => {
    if (!files.length) return
    loading(true)
    try {
      const pending: Source[] = []
      let size = items.flatMap((i) => Object.values(i.doc.assets)).reduce((sum, v) => sum + v.length, 0)
      if (files.length + items.length > 24) throw new Error('每次最多合并 24 份文档。')
      for (const file of files) {
        if (file.size > FILE_LIMIT) throw new Error('单个文件应小于 128 MB。')
        const doc = readDocument(new Uint8Array(await file.arrayBuffer()), file.name)
        size += Object.values(doc.assets).reduce((n, v) => n + v.length, 0)
        if (size > MAX_RAW) throw new Error('附件合计超过 256 MB，请分批处理。')
        pending.push({ key: id(), doc, enabled: doc.sheets.map(() => true) })
      }
      set((current) => [...current, ...pending])
    } catch (error) {
      e.error(error)
    } finally {
      loading(false)
    }
  }
  const submit = () => {
    try {
      const sources = items.map(({ doc, enabled }) => ({
        assets: doc.assets,
        sheets: doc.sheets.filter((_, i) => enabled[i]),
      }))
      e.merge(sources, asSheets)
    } catch (error) {
      e.error(error)
    }
  }
  return (
    <Dialog title="合并导图" width={530}>
      <div className="dialog-body merge-body">
        <div className="row">
          <h3>选择要合并的画布</h3>
          <Button
            className="outline"
            disabled={busy}
            icon={busy ? LoaderCircle : FilePlus}
            size={16}
            onClick={() => input.current?.click()}
          >
            添加文件
          </Button>
        </div>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          accept={fileAccept}
          onChange={(event) => {
            void add(Array.from(event.target.files ?? []))
            event.currentTarget.value = ''
          }}
        />
        {items.length ? (
          <div className="merge-list">
            {items.map(({ key, doc, enabled }) => (
              <div key={key}>
                <div className="row">
                  <strong>{doc.name}</strong>
                  <Button
                    icon={Trash2}
                    tip={'移除 ' + doc.name}
                    size={15}
                    onClick={() => set(items.filter((x) => x.key !== key))}
                  />
                </div>
                {doc.sheets.map((s, i) => (
                  <label key={s.id}>
                    <input
                      type="checkbox"
                      checked={enabled[i]}
                      onChange={() =>
                        set(
                          items.map((item) =>
                            item.key === key
                              ? { ...item, enabled: enabled.map((v, j) => (i === j ? !v : v)) }
                              : item,
                          ),
                        )
                      }
                    />
                    <span>{s.title}</span>
                    <small>{lookup(s.rootTopic).size} 个主题</small>
                  </label>
                ))}
              </div>
            ))}
          </div>
        ) : (
          <button className="merge-empty" onClick={() => input.current?.click()} disabled={busy}>
            <Layers3 size={26} />
            可以一次选择多份 .xmind 或大纲文件
          </button>
        )}
        <h3>合并到「{e.get().doc.name}」</h3>
        <div className="seg">
          <button className={asSheets ? 'active' : ''} onClick={() => mode(true)}>
            追加为新画布
          </button>
          <button className={!asSheets ? 'active' : ''} onClick={() => mode(false)}>
            插入为子分支
          </button>
        </div>
        <small>
          {asSheets
            ? '每张选中画布会成为独立工作表。'
            : '每张画布的中心主题将成为「' + e.node.title + '」的子主题。'}
          原文件会保留，合并可以一次撤销。未选中的目标画布不会一起导入。
        </small>
      </div>
      <DialogButtons
        ok={'合并' + (count ? ' ' + count + ' 张画布' : '')}
        disabled={busy || !count}
        onClick={submit}
      />
    </Dialog>
  )
}
