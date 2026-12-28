'use strict'
const { app, dialog } = require('electron')
const path = require('node:path')
const { start, register, documentFrom } = require('./shell.cjs')

register()
app.setAppUserModelId('app.zhitu.mindmap')
const fs = require('node:fs')
const cli =
  process.argv.includes('--zhitu-stdio') && process.env.ZHITU_CLI_SECRET
    ? { port: Number(process.env.ZHITU_CLI_PORT), secret: process.env.ZHITU_CLI_SECRET }
    : null
delete process.env.ZHITU_CLI_PORT
delete process.env.ZHITU_CLI_SECRET
const profile = cli
  ? fs.mkdtempSync(path.join(app.getPath('temp'), 'zhitu-cli-'))
  : path.join(app.getPath('appData'), 'Zhitu')
fs.mkdirSync(profile, { recursive: true })
app.setPath('userData', profile)
app.setPath('sessionData', profile)
const args = process.argv.slice(process.defaultApp ? 2 : 1)
const resources = app.isPackaged
  ? process.resourcesPath
  : path.resolve(__dirname, '../../.cache/windows/resources')
async function verifyResources(names) {
  if (!app.isPackaged) return
  const { createHash } = require('node:crypto')
  const manifest = require('./integrity.json')
  for (const name of names) {
    const hash = createHash('sha256')
    for await (const chunk of fs.createReadStream(path.join(resources, name))) hash.update(chunk)
    if (hash.digest('hex') !== manifest[name]) throw Error('安装文件损坏，请重新安装枝图。')
  }
}
if (cli) {
  app.on('quit', () => {
    try {
      fs.rmSync(profile, { recursive: true, force: true })
    } catch {}
  })
  app.disableHardwareAcceleration()
  const { connect } = require('./agent.cjs')
  app
    .whenReady()
    .then(() => connect(resources, cli, () => verifyResources(['Agent.html'])))
    .then(
      (status) => app.exit(status),
      () => app.exit(1),
    )
} else if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  const queued = []
  let desktop
  app.on('second-instance', (_event, argv, cwd) => {
    const file = documentFrom(argv.slice(1), cwd)
    if (desktop) desktop.openExternal(file)
    else queued.push(file)
  })
  app.on('window-all-closed', () => app.quit())
  app
    .whenReady()
    .then(async () => {
      await verifyResources([
        'index.html',
        'zhitu-room.exe',
        'zhitu-agent.exe',
        'zhitu-update.exe',
        'zhitu-media.exe',
        'zhitu-speech.exe',
      ])
      desktop = await start({ resources, initial: documentFrom(args) })
      for (const file of queued) desktop.openExternal(file)
    })
    .catch((error) => {
      dialog.showErrorBox('枝图启动失败', error.message)
      app.exit(1)
    })
}
