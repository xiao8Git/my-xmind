'use strict'
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { createInterface } = require('node:readline')
const { createHash } = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')

function argumentsFor(request) {
  if (!/^[a-f0-9]{26}$/.test(request.requestId) || typeof request.requestId !== 'string')
    throw Error('更新请求编号无效。')
  if (request.action === 'checkUpdates') return ['--check']
  if (
    request.action !== 'installUpdate' ||
    typeof request.version !== 'string' ||
    !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(request.version) ||
    typeof request.digest !== 'string' ||
    !/^sha256:[0-9a-f]{64}$/.test(request.digest)
  )
    throw Error('更新版本或校验信息无效。')
  return ['--install', request.version, request.digest]
}

// Launch the verified helper outside the installation tree. Otherwise Windows
// holds a lock on the very executable the upgrade needs to replace.
async function helperCopy(source, profile, digest) {
  const cache = path.join(profile, 'Updater')
  await fs.mkdir(cache, { recursive: true })
  const executable = path.join(cache, 'zhitu-update.exe')
  const bytes = await fs.readFile(source)
  if (createHash('sha256').update(bytes).digest('hex') !== digest)
    throw Error('更新程序校验失败，请重新安装枝图。')
  const temporary = path.join(cache, 'incoming-' + process.pid + '.tmp')
  await fs.writeFile(temporary, bytes, { flag: 'wx' })
  try {
    await fs.rename(temporary, executable)
  } catch (error) {
    await fs.unlink(temporary).catch(() => {})
    throw error
  }
  return executable
}

class Updates {
  constructor({ resources, profile, digest, progress, flush, quit, launch = spawn }) {
    this.source = path.join(resources, 'zhitu-update.exe')
    this.profile = profile
    this.digest = digest
    this.progress = progress
    this.flush = flush
    this.quit = quit
    this.launch = launch
  }
  cancel(id) {
    const task = this.active
    if (!task || task.committed || (id !== undefined && task.id !== id)) return
    this.active = undefined
    task.cancelled = true
    if (task.installing) task.child?.stdin.end()
    else task.child?.kill()
  }
  async run(request) {
    if (this.active) throw Error('已有更新任务正在进行。')
    const args = argumentsFor(request)
    const installing = request.action === 'installUpdate'
    if (installing && !this.digest) throw Error('请使用完整的 Windows 正式版进行更新。')
    const task = { id: request.requestId, installing }
    this.active = task
    try {
      const exe = installing ? await helperCopy(this.source, this.profile, this.digest) : this.source
      if (task.cancelled) throw Error('更新已取消。')
      const child = this.launch(exe, args, {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
        detached: installing,
        cwd: path.dirname(exe),
      })
      task.child = child
      child.stdin.on('error', () => {})
      await once(child, 'spawn')
      const reader = createInterface({ input: child.stdout, crlfDelay: Infinity })
      for await (const line of reader) {
        if (task.cancelled) throw Error('更新已取消。')
        const event = JSON.parse(line)
        if (event.stage === 'error') throw Error(event.message)
        if (!installing) return event
        if (event.stage !== 'ready') {
          this.progress(task.id, event)
          continue
        }
        // Never use the normal "close anyway" path for an automatic restart.
        if (!(await this.flush()) || task.cancelled || child.exitCode !== null || child.stdin.destroyed)
          throw Error('本机草稿未能安全保存，请先另存导图再更新。')
        await new Promise((resolve, reject) => {
          child.stdin.end('install\n', (error) => (error ? reject(error) : resolve()))
        })
        task.committed = true
        child.stdout.destroy()
        child.unref()
        this.quit()
        return null
      }
      throw Error(task.cancelled ? '更新已取消。' : '更新程序意外停止，请重新检查。')
    } finally {
      if (this.active === task) this.active = undefined
      if (!task.committed) task.child?.stdin.end()
    }
  }
}
module.exports = { Updates, argumentsFor, helperCopy }
