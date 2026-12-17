import { useState } from 'react'
import { Check, Copy, Eye, LoaderCircle, LockKeyhole, PencilLine, Radio, UsersRound } from 'lucide-react'
import { editor as e } from '../core/editor'
import { canHost, disconnect, incoming, linkFor, startRoom, useRoom } from '../live/room'
import { copyText, desktopApp } from '../io/bridge'
import { Button, Dialog, Toggle } from './common'

function Invitation({ label, url, read = false }: { label: string; url: string; read?: boolean }) {
  const [copied, set] = useState(false)
  return (
    <div className="stack">
      <strong className="room-label">
        {read ? <Eye size={16} /> : <PencilLine size={16} />}
        {label}
      </strong>
      <div className="field-group">
        <input readOnly value={url} aria-label={label} onFocus={(ev) => ev.target.select()} />
        <Button
          tip={'复制' + label}
          icon={copied ? Check : Copy}
          size={15}
          onClick={() =>
            void copyText(url)
              .then(() => {
                set(true)
                setTimeout(() => set(false), 2000)
              })
              .catch(e.error)
          }
        >
          {copied ? '已复制' : '复制'}
        </Button>
      </div>
    </div>
  )
}
function initialName() {
  try {
    return localStorage.getItem('zhitu-display-name') ?? ''
  } catch {
    return ''
  }
}
export function Collaboration() {
  const room = useRoom()
  const [name, setName] = useState(initialName)
  const [link, setLink] = useState(incoming ? linkFor(incoming) : '')
  const [join, setJoin] = useState(!!incoming || !canHost)
  const [lan, setLan] = useState(false)
  const [leaving, leave] = useState(false)
  const owner = room.role === 'host',
    busy = room.connection === 'connecting'
  const action = owner ? '结束协作' : '退出协作'
  const members = [{ id: 'me', name: room.name, color: room.color, viewer: room.role === 'read' }, ...room.peers]
  return (
    <Dialog title="实时协作" width={490} className="room">
      {room.role ? (
        <>
          <div className="dialog-body">
            <div className={'room-state' + (room.connection === 'offline' ? ' offline' : '')}>
              <Radio size={19} />
              <span>
                {room.connection === 'offline'
                  ? '网络断开，正在重连'
                  : room.pending
                    ? '正在同步 ' + room.pending + ' 项修改'
                    : '已连接 · ' + (owner ? '主持人' : room.role === 'read' ? '只读' : '可编辑')}
              </span>
              <span>{members.length} 人在线</span>
            </div>
            {room.invite && (
              <>
                <Invitation label="编辑链接" url={room.invite.edit} />
                <Invitation label="只读链接" url={room.invite.read} read />
                <small>
                  {room.invite.read.startsWith('http://127.0.0.1:')
                    ? '仅限本机使用。'
                    : room.invite.read.startsWith('http:')
                      ? '局域网连接未加密，请仅在可信网络分享。'
                      : ''}
                  持有链接的人可访问整份文档。结束协作后邀请失效，已经保存的副本仍会保留。
                </small>
              </>
            )}
            <div className="stack">
              <h3>参与者</h3>
              <div className="members">
                {members.map((p) => (
                  <div key={p.id}>
                    <b style={{ background: p.color }}>{p.name?.slice(0, 1)}</b>
                    <span>
                      {p.name}
                      {p.id === 'me' ? '（我）' : ''}
                    </span>
                    <small>{p.viewer ? '只读' : p.id === 'me' && owner ? '主持人' : '编辑'}</small>
                  </div>
                ))}
              </div>
            </div>
            {leaving && (
              <p className="danger">
                {owner ? '结束后所有参与者将断开连接。' : '退出后将保留本机副本。'}
                {room.pending ? '尚有修改未同步。' : ''}确认{action}吗？
              </p>
            )}
          </div>
          <footer className="dialog-actions">
            <Button
              className={leaving ? 'red' : 'outline danger'}
              onClick={() => {
                if (!leaving) leave(true)
                else void disconnect()
              }}
            >
              {leaving ? '确认' + action : action}
            </Button>
            <Button
              className="primary"
              onClick={() => {
                if (leaving) leave(false)
                else e.show(null)
              }}
            >
              {leaving ? '取消' : '完成'}
            </Button>
          </footer>
        </>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            try {
              localStorage.setItem('zhitu-display-name', name.trim())
            } catch {
              /* ephemeral */
            }
            void startRoom(name, lan, join ? link.trim() : undefined).catch(e.error)
          }}
        >
          <div className="dialog-body">
            <div className="seg">
              <button
                type="button"
                className={!join ? 'active' : ''}
                onClick={() => setJoin(false)}
                disabled={busy}
              >
                创建协作
              </button>
              <button type="button" className={join ? 'active' : ''} onClick={() => setJoin(true)} disabled={busy}>
                使用邀请链接
              </button>
            </div>
            {(join || canHost) && (
              <label className="stack">
                显示名称
                <input
                  autoFocus
                  required
                  maxLength={28}
                  value={name}
                  onChange={(ev) => setName(ev.target.value)}
                  placeholder="其他人将看到这个名字"
                  disabled={busy}
                />
              </label>
            )}
            {join ? (
              <>
                <label className="stack">
                  邀请链接
                  <input
                    type="url"
                    required
                    placeholder="粘贴主持人发送的链接"
                    value={link}
                    onChange={(ev) => setLink(ev.target.value)}
                    disabled={busy}
                  />
                </label>
                <small>
                  加入后将切换到共享导图。链接决定编辑权限，其他成员能看到你的名称、选择和光标。请仅使用可信来源的链接。
                </small>
              </>
            ) : canHost ? (
              <>
                <div className="room-state">
                  <UsersRound size={18} />
                  <span>{e.get().doc.name}</span>
                  <span>{e.get().doc.sheets.length} 张画布</span>
                </div>
                {desktopApp && (
                  <Toggle label="允许同一局域网中的设备加入" checked={lan} change={setLan} disabled={busy} />
                )}
                <p>
                  {desktopApp
                    ? lan
                      ? '局域网连接使用未加密的 HTTP，请仅在可信网络开启。'
                      : '当前仅限本机。可以在其他浏览器窗口打开邀请链接。'
                    : '将通过当前自托管服务共享。'}
                  所有画布及附件均可被加入者查看、导出。编辑与只读链接可以分别复制。
                </p>
                <small className="room-label">
                  <LockKeyhole size={15} />
                  切换文档或退出主持窗口会结束会话。协作记录仅在服务内存中暂存。
                </small>
              </>
            ) : (
              <div className="stack">
                <h3>从本机发起协作</h3>
                <p>
                  桌面版可直接创建房间。网页版可以在源码目录运行 <code>npm run collab</code>
                  ，通过终端中的管理链接进入编辑器，再打开要分享的文件。
                </p>
                <small>成员只需通过邀请链接加入，无需安装软件。</small>
              </div>
            )}
            {room.failure && (
              <p role="alert" className="danger">
                {room.failure}
              </p>
            )}
          </div>
          <footer className="dialog-actions">
            <Button className="outline" onClick={() => e.show(null)}>
              取消
            </Button>
            {(canHost || join) && (
              <Button
                className="primary"
                type="submit"
                disabled={busy || !name.trim() || (join && !link.trim())}
                icon={busy ? LoaderCircle : UsersRound}
                size={16}
              >
                {busy ? '连接中…' : join ? '加入协作' : '创建协作'}
              </Button>
            )}
          </footer>
        </form>
      )}
    </Dialog>
  )
}
