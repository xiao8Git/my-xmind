import { Outline } from './view/Outline'
import { Tasks } from './view/Tasks'
import { Presentation } from './view/Presentation'
import './ui/views.css'
import { installShortcuts } from './ui/shortcuts'
import { useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, FileUp, X } from 'lucide-react'
import { editor as e, useSession } from './core/editor'
import { Canvas } from './view/Canvas'
import { ContextMenu, EditorHeader, StatusBar, Toolbar, ZenExit } from './ui/Chrome'
import { Inspector } from './ui/Inspector'
import { Dialogs } from './ui/Dialogs'
import { SearchBox } from './ui/Search'
import { Assistant, ModelSetup } from './ui/Assistant'
import { AgentSetup } from './ui/AgentSetup'
import { Collaboration } from './ui/Collaboration'
import { cursor, useRoom } from './live/room'
import { Button } from './ui/common'
import { addAsset, openFile, openHref } from './io/files'

export function App() {
  const s = useSession()
  const room = useRoom()
  useEffect(installShortcuts, [])
  const [mini, setMini] = useState(false)
  const [drop, setDrop] = useState(false)
  useEffect(() => {
    document.title = s.doc.name + ' · 枝图'
  }, [s.doc.name])
  return (
    <div
      className={'app' + (s.zen ? ' zen' : '')}
      onDragOver={(ev) => {
        if (ev.dataTransfer.types.includes('Files')) {
          ev.preventDefault()
          if (!s.modal && !s.presenting) setDrop(true)
        }
      }}
      onDragLeave={(ev) => {
        if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) setDrop(false)
      }}
      onDrop={(ev) => {
        if (!ev.dataTransfer.files.length) return
        ev.preventDefault()
        setDrop(false)
        if (s.modal || s.presenting) return
        const file = ev.dataTransfer.files[0]
        void (file.type.startsWith('image/') ? addAsset(file) : openFile(file)).catch(e.error)
      }}
    >
      {!s.zen && <EditorHeader participants={room.role ? room.peers.length + 1 : 0} />}
      <div className="workspace">
        <main className={'work-area view-' + s.view}>
          {!s.zen && (s.view === 'map' || s.view === 'outline') && <Toolbar />}
          {s.view === 'map' && (
            <Canvas
              mini={mini}
              activateLink={openHref}
              onCursor={room.role ? cursor : undefined}
              peers={room.peers.filter((p) => p.sid === s.sid)}
            />
          )}
          {s.view === 'outline' && <Outline />}
          {(s.view === 'board' || s.view === 'gantt') && <Tasks key={s.sid} />}
          {s.zen && <ZenExit />}
          {s.search && <SearchBox />}
        </main>
        <Inspector ai={<Assistant key={s.key} />} />
      </div>
      {!s.zen && <StatusBar mini={mini} toggleMini={() => setMini((v) => !v)} />}
      {drop && (
        <div className="drop-zone">
          <FileUp size={38} />
          松开以打开文件或插入图片
        </div>
      )}
      {s.menu && <ContextMenu />}
      {s.modal && (
        <Dialogs
          extra={
            s.modal === 'agentSetup' ? (
              <AgentSetup />
            ) : s.modal === 'aiSetup' ? (
              <ModelSetup />
            ) : s.modal === 'collab' ? (
              <Collaboration />
            ) : null
          }
        />
      )}
      {s.presenting && <Presentation />}
      {s.toast && (
        <div className={'toast' + (s.toast.error ? ' error' : '')} role="status">
          {s.toast.error ? <AlertCircle size={18} /> : <CheckCircle2 size={17} />}
          <span>{s.toast.text}</span>
          <Button icon={X} size={14} tip="关闭提示" onClick={() => e.patch({ toast: undefined })} />
        </div>
      )}
    </div>
  )
}
