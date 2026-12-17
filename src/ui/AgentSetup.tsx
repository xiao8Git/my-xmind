import { useState } from 'react'
import { Cable, Check, Copy, FolderOpen } from 'lucide-react'
import { agentConfig, configKinds, type AgentFolder, type ConfigKind } from '../agent/config'
import { editor as e } from '../core/editor'
import { copyText, native } from '../io/bridge'
import { Button, Dialog, Toggle, mod } from './common'

export function AgentSetup({ close }: { close?: () => void }) {
  const [entry, setEntry] = useState<AgentFolder>()
  const [kind, select] = useState<ConfigKind>('json')
  const [write, allow] = useState(false)
  const [error, report] = useState('')
  const [copied, remember] = useState('')
  const [busy, wait] = useState(false)
  const text = entry ? agentConfig(entry, kind, write) : ''
  const leave = close ?? (() => e.show(null))
  async function choose() {
    if (busy) return
    wait(true)
    report('')
    try {
      const next = await native<AgentFolder | null>('agentFolder')
      if (next) {
        setEntry(next)
        allow(false)
        remember('')
      }
    } catch (err) {
      report(err instanceof Error ? err.message : '无法选择文件夹。')
    } finally {
      wait(false)
    }
  }
  async function copy() {
    try {
      await copyText(text)
      remember(text)
      report('')
    } catch (err) {
      report(err instanceof Error ? err.message : '请选中文本，按 ' + mod + 'C 复制。')
    }
  }
  const terminal = kind === 'shell'
  const done = !!text && copied === text
  return (
    <Dialog title="连接外部 AI 工具" width={570} className="agent-config" close={leave}>
      <div className="dialog-body">
        <div className="ai-help">
          <Cable size={18} />
          <div>
            通过本机 MCP 服务，让其他 AI 工具读取、检查或生成 .xmind 文件。
            <p>
              请选择专用文件夹。客户端可读取该层导图及其备注和任务，可能会向所用模型发送内容。枝图不会自动连接或修改客户端设置。
            </p>
          </div>
        </div>
        <div className="agent-folder">
          <div>
            {entry ? (
              <>
                <strong title={entry.folder}>{entry.folder.split(/[\\/]/).filter(Boolean).at(-1) || '/'}</strong>
                <small dir="ltr" title={entry.folder}>
                  {entry.folder}
                </small>
              </>
            ) : (
              <span>还没有选择导图文件夹</span>
            )}
          </div>
          <Button
            className={entry ? 'outline' : 'primary'}
            data-agent-folder=""
            icon={FolderOpen}
            size={15}
            disabled={busy}
            onClick={() => void choose()}
          >
            {entry ? '更换文件夹' : '选择文件夹'}
          </Button>
        </div>
        {entry && (
          <>
            <div className="agent-formats" aria-label="连接格式" role="group">
              {(Object.keys(configKinds) as ConfigKind[]).map((key) => (
                <Button
                  key={key}
                  active={key === kind}
                  onClick={() => {
                    select(key)
                    report('')
                  }}
                >
                  {configKinds[key]}
                </Button>
              ))}
            </div>
            {!terminal && (
              <div className="agent-access">
                <Toggle label="允许生成新文件" checked={write} change={allow} />
                <small>
                  {write
                    ? '可新建、修改副本和转换格式。同名文件会被拒绝，原件不会被覆盖。'
                    : '只读模式仅允许列出导图、读取主题和检查文件。'}
                </small>
              </div>
            )}
            <textarea
              aria-label="连接配置"
              readOnly
              spellCheck={false}
              value={text}
              onFocus={(ev) => ev.currentTarget.select()}
            />
            <small>
              {terminal
                ? '在终端执行这条命令可只读列出导图。无需安装 Node.js 或启动枝图窗口。'
                : kind === 'codex'
                  ? '将这段内容合并到 Codex 使用的 config.toml。若已有同名配置，请更新原有段落。'
                  : '在支持 stdio 的客户端设置中添加 zhitu。已有 mcpServers 时，只合并其中的 zhitu 项。'}
              {!terminal && ' 移动应用或文件夹后请重新生成配置。'}
            </small>
          </>
        )}
        {error && (
          <small role="alert" className="danger">
            {error}
          </small>
        )}
      </div>
      <footer className="dialog-actions">
        <Button className="outline" onClick={leave}>
          {close ? '返回 AI 设置' : '关闭'}
        </Button>
        {entry && (
          <Button className="primary" icon={done ? Check : Copy} size={15} onClick={() => void copy()}>
            {done ? '已复制' : terminal ? '复制命令' : '复制配置'}
          </Button>
        )}
      </footer>
    </Dialog>
  )
}
