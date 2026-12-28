import { useSyncExternalStore } from 'react'
import { editor as e } from '../core/editor'
import { type Point, id } from '../core/model'
import { desktopApp, native } from '../io/bridge'
import { flush, schedule } from '../io/library'
import { fromBase64 } from '../io/assets'
import { MB } from '../io/archive'
import type { Peer } from '../view/Drawing'
import { SharedBook, mergeUpdates } from './shared'

type Role = 'host' | 'edit' | 'read'
type Member = Peer & { viewer: boolean }
export type Endpoint = { url: string; secret: string }
interface HostInfo {
  local: string
  public: string
  secret: string
}
type Invites = { edit: string; read: string }
interface Sync {
  role: Role
  rev: number
  epoch: number
  updates: string[]
  peers: Member[]
}
interface RoomView {
  role?: Role
  invite?: Invites
  peers: Member[]
  connection: 'ready' | 'connecting' | 'offline'
  pending: number
  name?: string
  color?: string
  failure?: string
}
const idle: RoomView = { connection: 'ready', peers: [], pending: 0 }
let state = idle
const listeners = new Set<() => void>()
function notify(change: Partial<RoomView>) {
  state = { ...state, ...change }
  listeners.forEach((run) => run())
}
export const useRoom = () =>
  useSyncExternalStore(
    (callback) => {
      listeners.add(callback)
      return () => {
        listeners.delete(callback)
      }
    },
    () => state,
  )
export function parseLink(raw: string, kind = 'join'): Endpoint {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    throw new Error('请粘贴完整的枝图邀请链接。')
  }
  const secret = new URLSearchParams(url.hash.slice(1)).get(kind)
  if (
    !secret ||
    !/^[a-zA-Z0-9_-]{43}$/.test(secret) ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error('链接无效，请复制主持人提供的完整邀请。')
  return { url: url.origin, secret }
}
function invited(kind: string) {
  try {
    return parseLink(location.href, kind)
  } catch {
    return undefined
  }
}
export let incoming = invited('join')
const host = invited('host')
export const canHost = !!host || desktopApp
export const linkFor = (config: Endpoint) => config.url + '/#join=' + config.secret
export function initRoom() {
  if (incoming || host) {
    try {
      history.replaceState(null, '', location.pathname)
    } catch {
      /* file:// may not implement history */
    }
    if (incoming) e.show('collab')
    if (host) e.notify('协作服务已就绪。请先打开导图，再点击「实时协作」。')
  }
  window.addEventListener('hashchange', () => {
    const next = invited('join')
    if (next && !session) {
      incoming = next
      e.show('collab')
    }
  })
  window.addEventListener('pagehide', () => void disconnect())
}
class RoomError extends Error {
  fatal: boolean
  constructor(status: number) {
    const errors: Record<number, string> = {
      401: '需要邀请链接。',
      403: '链接已失效或没有权限。',
      409: '此服务正在分享另一份导图。',
      410: '主持人已结束协作。',
      413: '协作文档或单次修改超过 40 MB，请移除部分附件。',
      429: '协作人数达到上限。',
      507: '本次协作记录已满，请保留本机副本并重新创建。',
    }
    super(errors[status] ?? '协作请求未完成（HTTP ' + status + '）')
    this.fatal = [401, 403, 409, 410, 413, 429, 507].includes(status)
  }
}
async function api<T>(
  target: Endpoint,
  path: string,
  data?: Uint8Array | object,
  signal?: AbortSignal,
): Promise<T> {
  const binary = data instanceof Uint8Array
  if (binary && data.length > 40 * MB) throw new RoomError(413)
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  const timeout = setTimeout(
    abort,
    path === 'end' || path === 'leave' ? 3000 : path.startsWith('sync') ? 50000 : 75000,
  )
  try {
    if (signal?.aborted) throw new DOMException('已离开', 'AbortError')
    const response = await fetch(target.url + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      cache: 'no-store',
      headers: {
        Authorization: 'Bearer ' + target.secret,
        ...(data ? { 'Content-Type': binary ? 'application/octet-stream' : 'application/json' } : {}),
      },
      body: binary ? new Uint8Array(data) : data ? JSON.stringify(data) : undefined,
      signal: controller.signal,
      keepalive: path === 'end' || path === 'leave',
    })
    if (!response.ok) throw new RoomError(response.status)
    if (response.status === 204) return undefined as T
    return (await response.json()) as T
  } catch (error) {
    if (error instanceof RoomError || signal?.aborted) throw error
    throw new Error('无法连接协作服务。请确认主持人仍在线、网络可达且浏览器允许访问。')
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', abort)
  }
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const colors = ['#495BE4', '#D64F84', '#157F82', '#B66327', '#7553BD', '#477A22', '#2478B8']
let session: Live | undefined
let closing: Promise<void> | undefined
export const inCollaboration = () => !!session || !!closing || !!state.role || state.connection === 'connecting'
class Live {
  private controller = new AbortController()
  private stop?: () => void
  private unselect?: () => void
  private queue: Uint8Array[] = []
  private sending = false
  private leaving = false
  private timer?: ReturnType<typeof setInterval>
  private me: Member
  private dirty = true
  private lastSent = 0
  private busy = false
  private rev = 0
  private epoch = 0
  private offline = false
  constructor(
    private target: Endpoint,
    private book: SharedBook,
    private role: Role,
    name: string,
  ) {
    const uid = id()
    this.me = {
      id: uid,
      name,
      color: colors[parseInt(uid.slice(0, 4), 16) % colors.length],
      viewer: role === 'read',
    }
  }
  start(rev: number, invite?: Invites, peers?: Member[]) {
    this.rev = rev
    e.patch({ sessionName: this.me.name, readonly: this.me.viewer, editing: undefined })
    e.setSharedHistory((redo) => this.book.history(redo))
    this.book.onUpdate = (bytes) => {
      this.queue.push(bytes)
      notify({ pending: this.queue.length })
      void this.send()
    }
    this.stop = e.watch((doc, _, mode, merge) => {
      if (mode === 'edit' && !this.me.viewer) {
        try {
          this.book.write(doc, merge)
        } catch {
          this.fail(new RoomError(507))
        }
      }
    })
    this.unselect = e.subscribe(() => {
      const { sid, ids } = e.get()
      const tid = ids.at(-1)
      if (this.me.sid !== sid) {
        delete this.me.x
        delete this.me.y
      }
      if (this.me.sid !== sid || this.me.tid !== tid) {
        this.me.sid = sid
        this.me.tid = tid
        this.dirty = true
      }
    })
    this.me.sid = e.get().sid
    this.me.tid = e.get().ids.at(-1)
    notify({
      ...idle,
      role: this.role,
      invite,
      name: this.me.name,
      color: this.me.color,
      peers: peers ?? [],
      failure: undefined,
    })
    this.timer = setInterval(() => void this.presence(), 230)
    void this.presence()
    void this.poll()
    e.onSwitch = () => void disconnect()
  }
  cursor(p: Point) {
    this.me.x = Math.round(p.x)
    this.me.y = Math.round(p.y)
    this.dirty = true
  }
  private async presence() {
    if (this.busy || (!this.dirty && Date.now() - this.lastSent < 5200)) return
    this.dirty = false
    this.lastSent = Date.now()
    this.busy = true
    try {
      await api(this.target, 'peer', this.me, this.controller.signal)
    } catch (error) {
      this.fail(error)
    } finally {
      this.busy = false
    }
  }
  private fail(error: unknown) {
    if (this.controller.signal.aborted || this.leaving) return
    if (error instanceof RoomError && error.fatal) {
      void disconnect()
      e.notify(error.message + ' 当前画面已保留为独立副本。', true)
    } else if (!this.offline) {
      this.offline = true
      notify({ connection: 'offline' })
      e.notify('协作已断线，正在重连。本机编辑仍可继续。', true)
    }
  }
  private async send() {
    if (this.sending || this.controller.signal.aborted) return
    this.sending = true
    while (this.queue.length && !this.controller.signal.aborted) {
      const count = this.queue.length
      try {
        const bytes = mergeUpdates(this.queue.slice(0, count))
        await api(this.target, 'push', bytes, this.controller.signal)
        if (this.controller.signal.aborted) break
        this.queue.splice(0, count)
        if (!this.leaving) notify({ pending: this.queue.length })
      } catch (error) {
        if (this.leaving) break
        this.fail(error)
        await wait(2200)
      }
    }
    this.sending = false
  }
  private async poll() {
    while (!this.controller.signal.aborted) {
      try {
        const next = await api<Sync>(
          this.target,
          'sync?rev=' + this.rev + '&epoch=' + this.epoch,
          undefined,
          this.controller.signal,
        )
        if (this.controller.signal.aborted || this.leaving) break
        if (!Array.isArray(next.updates) || !Array.isArray(next.peers) || !Number.isInteger(next.rev))
          throw new RoomError(410)
        this.rev = next.rev
        this.epoch = next.epoch
        if (next.updates.length) {
          try {
            const incoming = next.updates.map(fromBase64)
            const doc = this.book.applyIfChanged(incoming)
            if (doc) e.remote(doc)
          } catch {
            void disconnect()
            e.notify('无法合并收到的修改。已停止协作并保留本机内容。', true)
            return
          }
        }
        this.offline = false
        notify({
          connection: 'ready',
          peers: next.peers.filter(
            (p) => p.id !== this.me.id && typeof p.name === 'string' && /^#[0-9a-f]{6}$/i.test(p.color),
          ),
        })
      } catch (error) {
        if (this.controller.signal.aborted) break
        this.fail(error)
        await wait(2300)
      }
    }
  }
  async close() {
    clearInterval(this.timer)
    this.leaving = true
    this.stop?.()
    this.unselect?.()
    this.book.close()
    e.onSwitch = undefined
    e.setSharedHistory()
    e.patch({ sessionName: undefined, readonly: false, modal: null })
    if (this.me.viewer) schedule()
    const host = this.role === 'host'
    // Finish queued edits once, with a bounded wait. An old room cannot
    // overwrite the editor after a document switch.
    if (!this.offline && this.queue.length) {
      const until = Date.now() + 2500
      while (this.sending && this.queue.length && Date.now() < until) await wait(35)
    }
    this.controller.abort()
    if (this.queue.length) e.notify('部分修改未能同步，已留在本机副本中。', true)
    try {
      await api(this.target, host ? 'end' : 'leave', { id: this.me.id })
    } catch {
      /* Disconnected peers expire on the server. */
    }
    if (desktopApp && host) await native('stopRoom').catch(() => {})
  }
}
export const cursor = (p: Point) => session?.cursor(p)
export async function disconnect() {
  if (!session) return
  const old = session
  session = undefined
  state = idle
  notify({})
  closing = old.close()
  try {
    await closing
  } finally {
    closing = undefined
  }
}
export async function startRoom(name: string, lan: boolean, join?: string) {
  if (closing) await closing
  if (session || state.connection === 'connecting') return
  if (!name.trim()) throw new Error('请填写显示名称。')
  const key = e.get().key
  let book: SharedBook | undefined
  let own: Endpoint | undefined
  let nativeRoom = false
  notify({ connection: 'connecting', failure: undefined })
  try {
    if (join) {
      const target = parseLink(join)
      const data = await api<Sync>(target, 'sync?rev=0')
      if (!['edit', 'read'].includes(data.role)) throw new Error('此链接不允许加入。')
      book = new SharedBook()
      const doc = book.apply(data.updates.map(fromBase64))
      await flush()
      if (e.get().key !== key || e.get().modal !== 'collab') throw new DOMException('已取消', 'AbortError')
      e.open(doc, undefined, doc.sheets[0].id, data.role === 'read')
      incoming = undefined
      session = new Live(target, book, data.role, name.trim())
      session.start(data.rev, undefined, data.peers)
      e.notify(data.role === 'read' ? '已加入只读会话' : '已加入协作，修改将实时同步')
    } else {
      let target = host
      if (desktopApp) {
        const info = await native<HostInfo>('startRoom', { lan })
        target = { url: info.local, secret: info.secret }
        nativeRoom = true
      }
      if (!target) throw new Error('请使用桌面版或从管理链接启动。')
      const snapshot = e.get().doc
      book = new SharedBook(snapshot)
      const res = await api<Invites & { public: string }>(target, 'start', book.snapshot())
      own = target
      if (e.get().key !== key || e.get().modal !== 'collab') throw new DOMException('已取消', 'AbortError')
      const url = res.public || target.url
      session = new Live(target, book, 'host', name.trim())
      session.start(1, { edit: linkFor({ url, secret: res.edit }), read: linkFor({ url, secret: res.read }) })
      if (snapshot !== e.get().doc) book.write(e.get().doc)
    }
  } catch (err) {
    if (own) void api(own, 'end', {}).catch(() => {})
    if (nativeRoom) void native('stopRoom').catch(() => {})
    book?.close()
    notify({
      connection: 'ready',
      failure: err instanceof DOMException ? undefined : err instanceof Error ? err.message : '无法建立会话。',
    })
  }
}
