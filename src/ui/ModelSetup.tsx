import { useEffect, useRef, useState } from 'react'
import { Cable } from 'lucide-react'
import { AgentSetup } from './AgentSetup'
import { CheckCircle2, CircleAlert, Cpu, Eye, EyeOff, LoaderCircle, RefreshCcw, Radio, Square } from 'lucide-react'
import { editor as e } from '../core/editor'
import { engines, type Engine } from '../core/assistant'
import {
  defaultConfig,
  discoverLocal,
  hasServer,
  listModels,
  settings,
  setSettings,
  testModel,
  type ModelChoice,
  type ModelConfig,
} from '../io/ai'
import { macApp, desktopApp, native } from '../io/bridge'
import { Button, Dialog, DialogButtons, Toggle } from './common'

type Status = { text: string; error?: boolean }
export function ModelSetup({ close }: { close?: () => void }) {
  const [agent, showAgent] = useState(false)
  const [config, set] = useState<ModelConfig>(settings)
  const [status, report] = useState<Status>()
  const [busy, wait] = useState<'list' | 'test' | 'auto'>()
  const [choices, show] = useState<ModelChoice[]>([])
  const [reveal, see] = useState(false)
  const current = useRef<AbortController | null>(null)
  const network = hasServer(config.engine)
  function change(patch: Partial<ModelConfig>, refresh = false) {
    report(undefined)
    set((prev) => ({ ...prev, ...patch }))
    if (refresh) {
      show([])
      see(false)
    }
  }
  const select = (engine: Engine) => {
    if (engine === config.engine) return
    change(
      engine === settings.engine ? { stream: true, ...settings } : { stream: true, ...defaultConfig(engine) },
      true,
    )
  }
  async function action(what: 'list' | 'test' | 'auto') {
    if (current.current) return
    const ac = new AbortController()
    current.current = ac
    wait(what)
    report(undefined)
    try {
      if (what === 'test') {
        await testModel(config, ac.signal)
        if (!ac.signal.aborted) report({ text: '模型已回复，可以生成内容。' })
      } else {
        const target = what === 'auto' ? await discoverLocal(ac.signal) : config
        if (ac.signal.aborted) return
        if (what === 'auto' && settings !== config && target.engine !== 'local') set(target)
        if (!hasServer(target.engine)) return
        const models = await listModels(target, ac.signal)
        if (ac.signal.aborted) return
        show(models)
        if (!models.length)
          report({ error: true, text: '服务已连接，列表中没有可用的对话模型。请先在服务中安装模型。' })
        else {
          if (!target.model || !models.some((m) => m.name === target.model))
            set({ ...target, model: models[0].name })
          report({ text: '找到 ' + models.length + ' 个对话模型，可从列表选择。' })
        }
      }
    } catch (error) {
      if (!ac.signal.aborted)
        report({ error: true, text: error instanceof Error ? error.message : '连接失败，请检查设置。' })
    } finally {
      if (current.current === ac) {
        current.current = null
        wait(undefined)
      }
    }
  }
  useEffect(() => {
    if (desktopApp && config.engine === 'local') void action('auto')
    return () => {
      current.current?.abort()
      current.current = null
    }
  }, [])
  useEffect(() => {
    let live = true
    if (config.engine === 'apple')
      void native<string>('modelStatus')
        .then((text) => live && report({ text, error: !text.includes('已就绪') }))
        .catch(() => live && report({ text: '系统暂不支持设备端模型。', error: true }))
    return () => {
      live = false
    }
  }, [config.engine])
  const leave = () => (close ? close() : e.show(null))
  if (agent) return <AgentSetup close={() => showAgent(false)} />
  return (
    <Dialog title="AI 设置" width={528} close={leave} className="model-dialog">
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (busy) return
          try {
            setSettings(config)
            leave()
            if (!close) e.patch({ panel: 'ai', zen: false })
            e.notify('已选择' + engines[config.engine])
          } catch (err) {
            report({ error: true, text: err instanceof Error ? err.message : '请检查模型设置。' })
          }
        }}
      >
        <div className="dialog-body">
          <label className="stack">
            处理方式
            <select
              disabled={!!busy}
              aria-label="处理方式"
              value={config.engine}
              onChange={(ev) => select(ev.target.value as Engine)}
            >
              {(['lmstudio', 'ollama', 'compatible', 'apple', 'local'] as Engine[])
                .filter((k) => k !== 'apple' || macApp)
                .map((k) => (
                  <option key={k} value={k}>
                    {engines[k]}
                    {k === 'local' ? ' · 规则与模板' : ''}
                  </option>
                ))}
            </select>
          </label>
          {config.engine === 'local' && (
            <div className="ai-help">
              <Cpu size={18} />
              <div>
                离线整理使用本地关键词、提取算法和问题模板。要自由生成、翻译或对话，请选择语言模型。
                <p>本机已有 LM Studio 或 Ollama 时，选择相应服务，然后点“获取模型”。</p>
              </div>
            </div>
          )}
          {network && (
            <>
              {config.engine === 'lmstudio' && (
                <small>先在 LM Studio 的 Developer 页面启动本地服务。建议选用已加载的模型，可减少等待时间。</small>
              )}
              {config.engine === 'ollama' && (
                <small>请先启动 Ollama，下载对话模型。使用云端模型可能会把输入转发给第三方。</small>
              )}
              <label className="stack">
                接口地址
                <input
                  type="url"
                  required
                  aria-label="接口地址"
                  disabled={!!busy}
                  placeholder="https://…/v1/chat/completions"
                  value={config.endpoint}
                  onChange={(ev) => change({ endpoint: ev.target.value, key: '', model: '' }, true)}
                />
              </label>
              <label className="stack">
                API 密钥（可选）
                <div className="ai-secret">
                  <input
                    type={reveal ? 'text' : 'password'}
                    autoComplete="off"
                    spellCheck={false}
                    aria-label="API 密钥"
                    disabled={!!busy}
                    placeholder="仅在当前窗口使用"
                    value={config.key}
                    onChange={(ev) => change({ key: ev.target.value })}
                  />
                  <Button
                    size={15}
                    tip={reveal ? '隐藏密钥' : '查看密钥'}
                    icon={reveal ? EyeOff : Eye}
                    onClick={() => see(!reveal)}
                  />
                </div>
              </label>
              <div className="stack">
                模型名称
                <div className="ai-model-line">
                  <input
                    required
                    disabled={!!busy}
                    list="available-models"
                    placeholder="获取列表或输入模型 ID"
                    value={config.model}
                    autoComplete="off"
                    aria-label="模型名称"
                    onChange={(ev) => change({ model: ev.target.value })}
                  />
                  <datalist id="available-models">
                    {choices.map((item) => (
                      <option key={item.name} value={item.name} />
                    ))}
                  </datalist>
                  <Button
                    icon={RefreshCcw}
                    size={14}
                    className="outline"
                    disabled={!!busy || !config.endpoint.trim()}
                    onClick={() => void action('list')}
                  >
                    获取模型
                  </Button>
                </div>
                {!!choices.length && (
                  <select
                    aria-label="选择可用模型"
                    disabled={!!busy}
                    value={choices.some((c) => c.name === config.model) ? config.model : ''}
                    onChange={(ev) => change({ model: ev.target.value })}
                  >
                    <option disabled value="">
                      从列表中选择
                    </option>
                    {choices.map((item) => (
                      <option key={item.name} value={item.name}>
                        {item.name}
                        {item.loaded ? ' · 已加载' : ''}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <Toggle
                label="流式输出"
                checked={config.stream !== false}
                disabled={!!busy}
                change={(stream) => change({ stream })}
              />
              <small>
                获取模型只查询列表，连接测试只发送测试短句。生成时会将选定内容交给以上服务。请确认地址、隐私和计费规则。密钥不会写进导图或本机草稿。
                {!desktopApp ? '浏览器需要服务端允许跨域访问。' : ''}
              </small>
            </>
          )}
          {busy ? (
            <div className="ai-status" role="status">
              <LoaderCircle className="spin" size={16} />
              <span>
                {busy === 'auto' ? '正在查找本机模型…' : busy === 'test' ? '正在等待模型回复…' : '正在获取模型…'}
              </span>
              <Button icon={Square} size={12} onClick={() => current.current?.abort()}>
                停止
              </Button>
            </div>
          ) : (
            <div className={'ai-status' + (status?.error ? ' danger' : '')} role="status">
              {status && (status.error ? <CircleAlert size={16} /> : <CheckCircle2 size={16} />)}
              <span>{status?.text}</span>
              {config.engine !== 'local' && (
                <Button
                  icon={Radio}
                  size={15}
                  className="outline"
                  disabled={network && !config.model.trim()}
                  onClick={() => void action('test')}
                >
                  测试连接
                </Button>
              )}
            </div>
          )}
          {desktopApp && (
            <div className="agent-open">
              <small>让其他 AI 工具处理本地导图</small>
              <Button
                disabled={!!busy}
                data-agent-setup=""
                icon={Cable}
                size={15}
                className="outline"
                onClick={() => showAgent(true)}
              >
                配置 MCP
              </Button>
            </div>
          )}
        </div>
        <DialogButtons ok="应用设置" disabled={!!busy} close={leave} />
      </form>
    </Dialog>
  )
}
