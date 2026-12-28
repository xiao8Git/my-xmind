'use strict'
const { contextBridge, ipcRenderer } = require('electron')

// The page receives neither the ipcRenderer nor native event objects.
const actions = new Set([
  'ready',
  'opened',
  'checkUpdates',
  'installUpdate',
  'cancelUpdate',
  'open',
  'save',
  'draftStore',
  'draftLoad',
  'draftList',
  'draftDelete',
  'link',
  'fullScreen',
  'model',
  'models',
  'generateImage',
  'youtubeVideo',
  'webText',
  'cancelModel',
  'startRoom',
  'stopRoom',
  'extractText',
  'transcribe',
  'synthesize',
  'agentFolder',
])
let listening = false
contextBridge.exposeInMainWorld('zhituWindows', {
  async postMessage(request) {
    if (!actions.has(request?.action)) throw Error('此功能不适用于 Windows。')
    const result = await ipcRenderer.invoke('zhitu:request', request)
    if (!result.ok) throw Error(result.message)
    return result.data
  },
  connect(handle, onStream, onUpdate) {
    if (listening) return
    listening = true
    ipcRenderer.on('zhitu:command', async (_event, id, action, payload) => {
      let ok = false
      try {
        ok = await handle(action, payload)
      } catch {}
      ipcRenderer.send('zhitu:reply', id, ok === true)
    })
    ipcRenderer.on('zhitu:update', (_event, id, event) => onUpdate?.(id, event))
    ipcRenderer.on('zhitu:piece', (_event, id, piece) => onStream(id, piece))
  },
})
