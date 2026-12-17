import { createRoot } from 'react-dom/client'
import { App } from './App'
import { Recovery } from './ui/Recovery'
import { editor } from './core/editor'
import { initLibrary } from './io/library'
import { incoming, initRoom } from './live/room'
import { installDesktop } from './io/desktop'
import './ui/base.css'
import './ui/editor.css'

async function start() {
  await initLibrary(!!incoming)
  initRoom()
  document.title = editor.get().doc.name + ' · 枝图'
  createRoot(document.getElementById('root')!).render(
    <Recovery>
      <App />
    </Recovery>,
  )
  await installDesktop()
}
void start().catch((error) => {
  console.error(error)
  document.getElementById('root')!.textContent = '启动失败，请重新打开枝图。'
})
