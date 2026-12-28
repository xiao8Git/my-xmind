'use strict'
const path = require('node:path')
const fs = require('node:fs/promises')
const { randomUUID } = require('node:crypto')
const { app, BrowserWindow, ipcMain, protocol, session, shell, dialog, Menu } = require('electron')
const { Documents, Drafts, supported } = require('./storage.cjs')
const { Jobs, Room, model, article, remoteLink } = require('./services.cjs')
const { media } = require('./media.cjs')
const { Updates } = require('./updates.cjs')
const root = 'zhitu://app/index.html'

function register() {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'zhitu', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  ])
}
function documentFrom(args, cwd = process.cwd()) {
  const file = args.find(
    (v) =>
      typeof v === 'string' &&
      !v.startsWith('-') &&
      /\.(?:xmind|md|opml|mm|xml|json|docx|xlsx|pptx|csv|tsv|txt|markdown)$/i.test(v),
  )
  if (file && !file.includes('://')) return path.resolve(cwd, file)
}
function dialogs(window) {
  return {
    async open() {
      const picked = await dialog.showOpenDialog(window, {
        title: '打开思维导图',
        properties: ['openFile'],
        filters: [
          { name: '思维导图、Office 文档和大纲', extensions: supported },
          { name: 'Xmind 工作簿', extensions: ['xmind'] },
        ],
      })
      if (!picked.canceled) return picked.filePaths[0]
    },
    async save(name, conflict) {
      if (conflict) {
        const answer = await dialog.showMessageBox(window, {
          type: 'warning',
          title: '枝图',
          message: '原文件已被修改或移动',
          detail: '为保留其他程序的修改，请另存为新的文件。',
          buttons: ['另存副本', '取消'],
          cancelId: 1,
        })
        if (answer.response !== 0) return null
        name = name.replace(/\.xmind$/i, ' - 副本.xmind')
      }
      const ext = path.extname(name).slice(1)
      const result = await dialog.showSaveDialog(window, {
        title: '保存到文件',
        defaultPath: name,
        filters: /^[A-Za-z0-9]{1,12}$/.test(ext) ? [{ name: ext.toUpperCase() + ' 文件', extensions: [ext] }] : [],
        properties: ['showOverwriteConfirmation', 'createDirectory'],
      })
      if (!result.canceled) return result.filePath
    },
  }
}

async function start({ resources, initial, choose = dialogs, visible = true }) {
  Menu.setApplicationMenu(null)
  const jobs = new Jobs(),
    room = new Room(resources),
    documents = new Documents()
  const drafts = new Drafts(app.getPath('userData'))
  const ses = session.defaultSession
  // Give the editor a stable, isolated secure origin with a one-file protocol.
  // Arbitrary paths in the installation folder are not web resources.
  const html = await fs.readFile(path.join(resources, 'index.html'))
  ses.protocol.handle('zhitu', (req) =>
    req.url === root && req.method === 'GET'
      ? new Response(html, {
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
          },
        })
      : new Response(null, { status: 404 }),
  )
  const win = new BrowserWindow({
    title: '枝图',
    width: 1380,
    height: 895,
    minWidth: 840,
    minHeight: 590,
    backgroundColor: '#f6f8fc',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      devTools: false,
      spellcheck: false,
      backgroundThrottling: false,
    },
  })
  const contents = win.webContents
  const trusted = (event) =>
    !contents.isDestroyed() &&
    event.sender === contents &&
    event.senderFrame === contents.mainFrame &&
    event.senderFrame.url === root
  const trustedPage = (web) => web === contents && !web.isDestroyed() && web.getURL() === root
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', (event) => event.preventDefault())
  contents.on('will-attach-webview', (event) => event.preventDefault())
  ses.on('will-download', (event) => event.preventDefault())
  const allowed = (permission) =>
    [
      'clipboard-sanitized-write',
      'fullscreen',
      'local-network-access',
      'loopback-network',
      'local-network',
    ].includes(permission)
  ses.setPermissionCheckHandler(
    (web, permission, origin, details) =>
      trustedPage(web) && (allowed(permission) || (permission === 'media' && details.mediaType === 'audio')),
  )
  ses.setPermissionRequestHandler(async (web, permission, reply, details) => {
    if (!trustedPage(web)) return reply(false)
    if (permission !== 'media') return reply(allowed(permission))
    if (details.mediaTypes?.length !== 1 || details.mediaTypes[0] !== 'audio') return reply(false)
    try {
      const answer = await dialog.showMessageBox(win, {
        title: '枝图',
        message: '允许这次录音使用麦克风？',
        detail: '录音保存在本机。可以先试听，再插入主题或转写为文字。',
        buttons: ['允许', '取消'],
        defaultId: 0,
        cancelId: 1,
      })
      reply(answer.response === 0)
    } catch {
      reply(false)
    }
  })
  const pick = choose(win)
  const pending = new Map()
  let ready = false,
    closing = false,
    closed = false,
    writing = false
  function command(action, payload) {
    if (!ready || win.isDestroyed()) return Promise.resolve(false)
    const id = randomUUID()
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        resolve(false)
      }, 35000)
      pending.set(id, (value) => {
        clearTimeout(timer)
        resolve(value)
      })
      contents.send('zhitu:command', id, action, payload)
    })
  }
  const receive = (event, id, ok) => {
    if (!trusted(event)) return
    pending.get(id)?.(ok === true)
    pending.delete(id)
  }
  ipcMain.on('zhitu:reply', receive)
  const launchQueue = []
  let opening = false
  async function drain() {
    if (!ready || opening || closing) return
    opening = true
    try {
      while (launchQueue.length && !win.isDestroyed()) {
        const file = launchQueue.shift()
        try {
          if (!(await command('flush'))) throw Error('请先保存当前草稿。')
          const value = await documents.read(file)
          if (!(await command('file', value))) throw Error('请关闭对话框或退出演示后重新打开文件。')
        } catch (err) {
          if (!win.isDestroyed())
            await dialog.showMessageBox(win, {
              type: 'error',
              title: '枝图',
              message: '无法打开文件',
              detail: err.message,
            })
        }
      }
    } finally {
      opening = false
    }
  }
  const openExternal = (file) => {
    if (win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    if (file) {
      launchQueue.push(file)
      void drain()
    }
  }
  const canUpdate = () => !closing && !writing && !opening && !jobs.busy && !room.child
  const updates = new Updates({
    resources,
    profile: app.getPath('userData'),
    digest: app.isPackaged ? require('./integrity.json')['zhitu-update.exe'] : null,
    progress: (id, event) => {
      if (!contents.isDestroyed()) contents.send('zhitu:update', id, event)
    },
    flush: async () => {
      if (!canUpdate()) throw Error('请等当前操作结束并退出协作后再更新。')
      return (await command('flushUpdate')) && canUpdate()
    },
    quit: () => {
      closed = true
      win.close()
    },
  })
  contents.on('render-process-gone', () => updates.cancel())
  async function handle(value) {
    const { action, key, requestId } = value
    switch (action) {
      case 'ready': {
        if (ready) return null
        ready = true
        return initial ? documents.read(initial) : null
      }
      case 'opened': {
        void drain()
        if (process.argv.includes('--zhitu-updated=' + app.getVersion())) return 'updated'
        if (process.argv.includes('--zhitu-update-failed')) return 'failed'
        return null
      }
      case 'checkUpdates':
      case 'installUpdate':
        if (closing || !ready) throw Error('请稍后重试。')
        if (action === 'installUpdate' && !canUpdate()) throw Error('请等当前操作结束并退出协作后再更新。')
        return updates.run(value)
      case 'cancelUpdate':
        if (typeof requestId === 'string') updates.cancel(requestId)
        return null
      case 'open': {
        const file = await pick.open()
        return file ? documents.read(file) : null
      }
      case 'save':
        if (writing) throw Error('正在保存，请稍后重试。')
        writing = true
        try {
          return await documents.save(value, pick.save)
        } finally {
          writing = false
        }
      case 'link':
        return shell.openExternal(remoteLink(value.url))
      case 'fullScreen':
        return win.setFullScreen(!win.isFullScreen())
      case 'draftStore':
        return drafts.store(value.info, value.data)
      case 'draftList':
        return drafts.list()
      case 'draftLoad':
        return drafts.load(key)
      case 'draftDelete':
        return drafts.remove(key)
      case 'models':
      case 'model':
      case 'generateImage':
      case 'youtubeVideo':
        return jobs.run(
          requestId,
          (signal) =>
            model(value, signal, (piece) => {
              if (!contents.isDestroyed()) contents.send('zhitu:piece', requestId, piece)
            }),
          action === 'models' ? 13000 : 310000,
        )
      case 'cancelModel':
        return jobs.cancel(requestId)
      case 'webText':
        return jobs.run(requestId, (signal) => article(value.url, signal), 26000)
      case 'startRoom':
        return room.start(value.lan)
      case 'stopRoom':
        return room.stop()
      case 'transcribe':
      case 'extractText':
      case 'synthesize':
        return jobs.run(
          requestId,
          (signal) => media(resources, value, signal),
          action === 'transcribe' ? 1800000 : 90000,
        )
      case 'agentFolder': {
        const choice = await dialog.showOpenDialog(win, {
          title: '选择供 AI 工具使用的导图文件夹',
          properties: ['openDirectory'],
        })
        if (choice.canceled) return null
        return { command: path.join(resources, 'zhitu-agent.exe'), folder: choice.filePaths[0] }
      }
      default:
        throw Error('未知操作。')
    }
  }
  ipcMain.handle('zhitu:request', async (event, value) => {
    if (!trusted(event)) return { ok: false, message: '无法验证应用窗口。' }
    try {
      return { ok: true, data: await handle(value) }
    } catch (err) {
      const messages = {
        ENOENT: '文件不存在，请重新选择。',
        EPERM: '无法访问文件，可能正被其他程序占用。',
        ENOSPC: '磁盘空间不足。',
        EACCES: '没有文件访问权限。',
        EEXIST: '目标文件已存在，请换一个文件名。',
      }
      return {
        ok: false,
        message: messages[err.code] || (err.code ? '操作未完成，请检查文件和连接。' : err.message),
      }
    }
  })
  win.on('close', (event) => {
    if (closed || !ready || contents.isCrashed()) return
    event.preventDefault()
    if (closing) return
    closing = true
    updates.cancel()
    void (async () => {
      try {
        if (writing) {
          await dialog.showMessageBox(win, { message: '请等文件保存完成后再关闭。' })
          return
        }
        const ok = await command('flush')
        if (!ok) {
          const result = await dialog.showMessageBox(win, {
            type: 'warning',
            buttons: ['返回编辑', '仍然关闭'],
            defaultId: 0,
            cancelId: 0,
            message: '本机草稿保存失败',
            detail: '继续关闭可能丢失更改。建议先另存为 .xmind 文件。',
          })
          if (result.response !== 1) return
        }
        closed = true
        win.close()
      } finally {
        closing = false
      }
    })()
  })
  win.on('closed', () => {
    updates.cancel()
    jobs.stop()
    room.stop()
    for (const finish of pending.values()) finish(false)
    pending.clear()
    ipcMain.removeHandler('zhitu:request')
    ipcMain.off('zhitu:reply', receive)
    ses.protocol.unhandle('zhitu')
  })
  if (visible) win.once('ready-to-show', () => win.show())
  await win.loadURL(root)
  return { win, command, openExternal, documents, drafts }
}
module.exports = { start, register, documentFrom }
