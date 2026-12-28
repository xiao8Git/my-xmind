import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  BadgeCheck,
  CircleAlert,
  Download,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import { version } from '../../package.json'
import { editor as e, useSession } from '../core/editor'
import { desktopApp, macApp, openLink } from '../io/bridge'
import { checkUpdates, installUpdate, platforms, releases, type UpdateInfo } from '../io/updates'
import { useRoom } from '../live/room'
import { Button, Dialog, Logo } from './common'
import './updates.css'

type Phase = 'checking' | 'idle' | 'download' | 'verify' | 'restart' | 'error'
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const mb = (bytes: number) => (bytes / 1e6).toFixed(1) + ' MB'

export function UpdatesDialog() {
  const [info, setInfo] = useState<UpdateInfo>()
  const [phase, setPhase] = useState<Phase>('checking')
  const [percent, setPercent] = useState(0)
  const [error, setError] = useState('')
  const operation = useRef<AbortController | null>(null)
  const session = useSession()
  const room = useRoom()
  const checking = phase === 'checking'
  const installing = phase === 'download' || phase === 'verify' || phase === 'restart'
  const available = info && info.comparison > 0
  const blocked =
    room.role || room.connection === 'connecting'
      ? '请先退出实时协作，再更新枝图。'
      : session.saved === 'error'
        ? '本机草稿未保存，请先把导图另存为 .xmind 文件。'
        : ''
  const platform = info ? platforms[info.kind] : macApp ? platforms.mac : desktopApp ? 'Windows' : platforms.web

  async function check() {
    if (operation.current) return
    const operationNow = new AbortController()
    operation.current = operationNow
    setPhase('checking')
    setInfo(undefined)
    const timer = setTimeout(() => {
      if (operation.current !== operationNow || operationNow.signal.aborted) return
      operationNow.abort()
      operation.current = null
      setError('连接 GitHub 超时，请检查网络后重试。')
      setPhase('error')
    }, 25000)
    try {
      const result = await checkUpdates(operationNow.signal)
      if (operationNow.signal.aborted) return
      setInfo(result)
      setPhase('idle')
    } catch (err) {
      if (operationNow.signal.aborted) return
      setError(message(err))
      setPhase('error')
    } finally {
      clearTimeout(timer)
      if (operation.current === operationNow) operation.current = null
    }
  }
  useEffect(() => {
    void check()
    return () => {
      operation.current?.abort()
      operation.current = null
    }
  }, [])

  async function install() {
    if (!info || !available || blocked || operation.current) return
    const operationNow = new AbortController()
    operation.current = operationNow
    setPercent(0)
    setPhase('download')
    try {
      await installUpdate(info, operationNow.signal, (event) => {
        if (event.stage === 'verify') setPhase('verify')
        if (event.stage === 'download') setPercent(Math.min(100, Math.max(0, event.percent || 0)))
      })
      if (!operationNow.signal.aborted) setPhase('restart')
    } catch (err) {
      if (operationNow.signal.aborted) return
      setError(message(err))
      setPhase('error')
    } finally {
      if (operation.current === operationNow) operation.current = null
    }
  }

  function close() {
    if (phase === 'restart') return
    operation.current?.abort()
    e.show(null)
  }
  function cancelInstall() {
    operation.current?.abort()
    operation.current = null
    setPhase('idle')
  }
  const title = {
    checking: '正在检查更新…',
    idle: available ? '发现新版本' : info?.comparison === -1 ? '本机版本比正式版新' : '已是最新版本',
    download: '正在下载更新',
    verify: '正在验证更新包',
    restart: '正在重启枝图…',
    error: info ? '更新未完成' : '无法检查更新',
  }[phase]
  const busy = checking || installing
  return (
    <Dialog title="软件更新" width={486} className="update-dialog" close={close}>
      <div className="dialog-body">
        <div className="update-heading" role="status" aria-live="polite">
          <Logo size={50} />
          <div>
            <h3>{title}</h3>
            <div className="update-version">
              <span>枝图 {version}</span>
              {available && (
                <>
                  <ArrowRight size={14} />
                  <strong>{info.next}</strong>
                </>
              )}
              <span className="update-platform">{platform}</span>
            </div>
          </div>
          {busy ? (
            <LoaderCircle className="update-spinner" size={22} />
          ) : phase === 'error' ? (
            <CircleAlert size={22} color="var(--red)" />
          ) : (
            !available && <BadgeCheck size={24} color="#0a9377" />
          )}
        </div>
        {phase === 'error' ? (
          <p role="alert">{error}</p>
        ) : installing ? (
          <div className="update-progress">
            <progress aria-label="下载更新" max={100} value={phase === 'download' ? percent : 100} />
            <div>
              <span>
                {phase === 'download'
                  ? percent === 0
                    ? '正在核对发布文件…'
                    : info?.file && mb((info.file.size * percent) / 100) + ' / ' + mb(info.file.size)
                  : phase === 'verify'
                    ? '校验完成后将保存本机草稿并重启。'
                    : '将在新版本中恢复本机草稿。'}
              </span>
              {phase === 'download' && <strong>{percent}%</strong>}
            </div>
          </div>
        ) : available ? (
          <>
            <div className="update-details">
              <div>
                <b>版本 {info.next}</b>
                <span>{[info.date, info.file && mb(info.file.size)].filter(Boolean).join(' · ')}</span>
              </div>
              {info.notes && <p>{info.notes}</p>}
            </div>
            {info.manual ? (
              <p>{info.manual}</p>
            ) : (
              <div className="update-notice">
                <ShieldCheck size={18} />
                <p>
                  {blocked || (
                    <>
                      校验通过后将保存草稿并重启，保留原始 .xmind 文件。
                      {info.kind !== 'mac' && (
                        <span className="update-trust">
                          Windows 包通过 GitHub 校验，未使用 Authenticode 签名。
                        </span>
                      )}
                    </>
                  )}
                </p>
              </div>
            )}
          </>
        ) : (
          <p>
            {checking
              ? '正在查询 GitHub 正式版，不会上传导图内容。'
              : info?.comparison === -1
                ? '最新正式版为 ' + info.next + '，将保留当前版本。'
                : '已从 GitHub 检查正式版。' + (info?.date ? '此版本发布于 ' + info.date + '。' : '')}
          </p>
        )}
      </div>
      <footer className="dialog-actions">
        {!busy && (
          <button className="update-link" onClick={() => openLink(info?.page ?? releases)}>
            {info ? '发布说明' : 'GitHub 发布页'}
            <ExternalLink size={13} />
          </button>
        )}
        {busy ? (
          <Button disabled={phase === 'restart'} className="outline" onClick={checking ? close : cancelInstall}>
            {checking ? '取消' : '取消更新'}
          </Button>
        ) : phase === 'error' ? (
          <Button icon={RefreshCw} size={15} className="primary" onClick={check}>
            重新检查
          </Button>
        ) : available ? (
          <>
            <Button className="outline" onClick={close}>
              稍后
            </Button>
            {info.manual ? (
              <Button
                className="primary"
                icon={Download}
                size={16}
                onClick={() => openLink(info.file?.url ?? info.page)}
              >
                {info.file ? (info.kind === 'web' ? '下载离线版' : '手动下载') : '查看发布页'}
              </Button>
            ) : (
              <Button icon={Download} size={16} className="primary" disabled={!!blocked} onClick={install}>
                一键更新
              </Button>
            )}
          </>
        ) : (
          <>
            <Button icon={RefreshCw} size={15} className="outline" onClick={check}>
              再次检查
            </Button>
            <Button className="primary" onClick={close}>
              完成
            </Button>
          </>
        )}
      </footer>
    </Dialog>
  )
}
