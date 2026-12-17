import { type Action, type Engine, offline, prompts } from '../core/assistant'
import { id, type Topic } from '../core/model'
import { macApp, desktopApp, native } from './bridge'
import { imageMessage } from './vision'
import { frameJSON, ModelStream, visibleText } from './model-stream'
export { replyText } from './model-stream'

export interface ModelConfig {
  engine: Engine
  model: string
  endpoint: string
  key: string
  stream?: boolean
}
export type Turn = { role: 'user' | 'assistant'; content: string }
export type ModelPrompt = { system: string; user: string; history?: Turn[]; images?: string[] }
export type ModelChoice = { name: string; loaded: boolean }
export const initialModel: ModelConfig = { engine: 'local', model: '', endpoint: '', key: '' }
const storageKey = 'zhitu-model-settings'
const networkEngines = ['ollama', 'compatible', 'lmstudio']
export const hasServer = (engine: Engine) => networkEngines.includes(engine)
export function defaultConfig(engine: Engine): ModelConfig {
  return {
    ...initialModel,
    engine,
    endpoint:
      engine === 'ollama' ? 'http://127.0.0.1:11434' : engine === 'lmstudio' ? 'http://127.0.0.1:1234' : '',
  }
}
export const loopback = (url: URL) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
export function serviceURL(value: string) {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new Error('请输入完整的服务网址。')
  }
  if (url.username || url.password || url.search || url.hash)
    throw new Error('网址中请勿包含查询参数、账号或密钥。')
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback(url)))
    throw new Error('非本机模型服务需使用 HTTPS。')
  return url
}
export function endpointFor(engine: Engine, value: string) {
  const url = serviceURL(value)
  const path = url.pathname.replace(/\/+$/, '')
  if (engine === 'ollama')
    url.pathname = path.endsWith('/api/chat') ? path : path.endsWith('/api') ? path + '/chat' : path + '/api/chat'
  else url.pathname = path.endsWith('/chat/completions') ? path : (path || '/v1') + '/chat/completions'
  return url.href
}
function checkedService(config: ModelConfig) {
  const key = config.key.trim()
  if (/[\r\n]/.test(key)) throw new Error('密钥中含有换行。')
  if (key.length > 8192) throw new Error('请检查密钥长度。')
  return { ...config, endpoint: endpointFor(config.engine, config.endpoint), key }
}
export function validateConfig(config: ModelConfig) {
  if (!hasServer(config.engine)) return { ...initialModel, engine: config.engine }
  const model = config.model.trim()
  if (!model || model.length > 512 || /[\r\n]/.test(model)) throw new Error('请填写服务中可用的模型名称。')
  return checkedService({ ...config, model })
}
let hasPreference = false
function readSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as ModelConfig | null
    if (saved && [...networkEngines, 'local', ...(macApp ? ['apple'] : [])].includes(saved.engine)) {
      const result = validateConfig({ ...saved, key: '' })
      hasPreference = true
      return result
    }
  } catch {
    // Storage may be unavailable in private browsing.
  }
  return initialModel
}
export let settings = readSettings()
export function setSettings(next: ModelConfig) {
  settings = validateConfig(next)
  hasPreference = true
  try {
    localStorage.setItem(storageKey, JSON.stringify({ ...settings, key: '' }))
  } catch {
    // The in-memory configuration remains usable.
  }
}
export function cleanResult(content: string) {
  const value = visibleText(content)
    .trim()
    .replace(/^~~~(?:markdown|md|json)?\s*|~~~$/gi, '')
    .replace(/^\x60{3}(?:markdown|md|json)?\s*|\x60{3}$/gi, '')
    .trim()
  if (value.length > 60000 || value.split('\n').length > 1600) throw new Error('回复过长，请缩小材料范围。')
  if (!value) throw new Error('未生成可用内容，请重试。')
  return value
}
export const stopped = () => new DOMException('已停止', 'AbortError')
export function assertRunning(signal: AbortSignal) {
  if (signal.aborted) throw stopped()
}
const chunks = new Map<string, (chunk: string) => void>()
declare global {
  interface Window {
    zhituModelChunk?: (requestId: string, piece: string) => void
  }
}
if (desktopApp) window.zhituModelChunk = (key, text) => chunks.get(key)?.(text)

export const videoEndpoint = 'https://generativelanguage.googleapis.com/v1beta/interactions'
export async function transport(
  config: Pick<ModelConfig, 'key'>,
  action: 'model' | 'models' | 'deviceModel' | 'generateImage' | 'youtubeVideo',
  params: Record<string, string>,
  outer: AbortSignal,
  receive?: (piece: string) => void,
  timeoutMs = 240000,
) {
  assertRunning(outer)
  if (
    action === 'youtubeVideo' &&
    (params.url !== videoEndpoint || !config.key || !params.body || params.body.length > 32000)
  )
    throw new Error('请检查视频服务配置。')
  const limit = action === 'generateImage' ? 24_000_000 : 2_000_000
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  const abort = () => controller.abort()
  const signal = controller.signal
  outer.addEventListener('abort', abort, { once: true })
  const requestId = id()
  const cancel = () => void native('cancelModel', { requestId }).catch(() => {})
  try {
    if (desktopApp) {
      let callbackError: unknown
      if (receive)
        chunks.set(requestId, (chunk) => {
          if (signal.aborted || callbackError) return
          try {
            receive(chunk)
          } catch (error) {
            callbackError = error
          }
        })
      signal.addEventListener('abort', cancel, { once: true })
      const result = await native<string>(action, { requestId, key: config.key, ...params, stream: !!receive })
      assertRunning(signal)
      if (callbackError) throw callbackError
      return result
    }
    if (action === 'deviceModel') throw new Error('请在 Mac 版使用设备端模型。')
    const headers: Record<string, string> = {}
    if (params.body) headers['Content-Type'] = 'application/json'
    if (action === 'youtubeVideo') {
      headers['x-goog-api-key'] = config.key
      headers['Api-Revision'] = '2026-05-20'
    } else if (config.key) headers.Authorization = 'Bearer ' + config.key
    const res = await fetch(params.url, {
      method: action === 'models' ? 'GET' : 'POST',
      headers,
      ...(params.body ? { body: params.body } : {}),
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal,
    }).catch(() => {
      throw new Error('无法连接服务。请核对地址、服务状态和跨域设置，或使用桌面版。')
    })
    if (!res.ok) throw new Error('模型服务返回 HTTP ' + res.status + '，请检查地址、模型、权限和额度。')
    if (Number(res.headers.get('content-length')) > limit) throw new Error('服务回复过大。')
    const reader = res.body?.getReader()
    if (!reader) throw new Error('模型服务没有返回内容。')
    const decoder = new TextDecoder()
    let raw = ''
    let size = 0
    try {
      while (true) {
        const { value, done } = await reader.read()
        assertRunning(signal)
        if (done) break
        size += value.length
        if (size > limit) throw new Error('服务回复过大。')
        const piece = decoder.decode(value, { stream: true })
        raw += piece
        receive?.(piece)
      }
      raw += decoder.decode()
    } finally {
      void reader.cancel().catch(() => {})
    }
    return raw
  } catch (error) {
    if (outer.aborted) throw stopped()
    if (signal.aborted) throw new Error('服务响应超时，请缩短材料或检查服务状态。')
    if (typeof error === 'string') throw new Error(error)
    throw error
  } finally {
    clearTimeout(timeout)
    outer.removeEventListener('abort', abort)
    signal.removeEventListener('abort', cancel)
    chunks.delete(requestId)
  }
}
export function modelChoices(engine: Engine, raw: string): ModelChoice[] {
  const data = frameJSON(raw)
  const models = data?.data ?? data?.models
  if (!Array.isArray(models)) throw new Error('服务没有提供模型列表，可以手动输入模型名称。')
  const result = new Map<string, ModelChoice>()
  for (const item of models.slice(0, 1000)) {
    if (!item || typeof item !== 'object' || (item.type && ['embedding', 'embeddings'].includes(item.type)))
      continue
    const name = engine === 'ollama' ? (item.name ?? item.model) : (item.id ?? item.key)
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      name.length > 512 ||
      /(?:^|[-_/:])(?:embeddings?|embed|reranker)(?:$|[-_/:])/i.test(name)
    )
      continue
    const instances = Array.isArray(item.loaded_instances) ? item.loaded_instances : []
    if (instances.length) {
      for (const instance of instances) {
        const alias = typeof instance?.id === 'string' && instance.id ? instance.id : name
        result.set(alias, { name: alias, loaded: true })
      }
    } else result.set(name, { name, loaded: item.state === 'loaded' })
  }
  return [...result.values()].sort((a, b) => Number(b.loaded) - Number(a.loaded))
}
export async function listModels(input: ModelConfig, signal: AbortSignal, quick = false) {
  const config = checkedService(input)
  const read = async (url: string) => {
    const raw = await transport(config, 'models', { url }, signal, undefined, quick ? 2000 : 12000)
    return modelChoices(config.engine, raw)
  }
  if (config.engine === 'lmstudio') {
    const nativeURL = config.endpoint.replace(/\/v1\/chat\/completions$/, '/api/v1/models')
    if (nativeURL !== config.endpoint) {
      try {
        return await read(nativeURL)
      } catch {
        assertRunning(signal)
      }
    }
  }
  return read(
    config.endpoint.replace(
      /\/(?:api\/chat|chat\/completions)$/,
      config.engine === 'ollama' ? '/api/tags' : '/models',
    ),
  )
}
// Only look up a running local service when the AI interface is opened in
// the desktop app. Never contact a saved remote endpoint in the background.
export async function discoverLocal(signal: AbortSignal) {
  if (!desktopApp || hasPreference || settings.engine !== 'local') return settings
  for (const engine of ['lmstudio', 'ollama'] as const) {
    const config = defaultConfig(engine)
    try {
      const [model] = await listModels(config, signal, true)
      assertRunning(signal)
      if (hasPreference) return settings
      if (model && (engine === 'lmstudio' ? model.loaded : !/-cloud|:cloud$/i.test(model.name))) {
        settings = validateConfig({ ...config, model: model.name })
        return settings
      }
    } catch {
      assertRunning(signal)
    }
  }
  if (macApp && !hasPreference) {
    const status = await native<string>('modelStatus').catch(() => '')
    if (status.includes('已就绪') && !signal.aborted && !hasPreference) settings = defaultConfig('apple')
  }
  return settings
}
export async function generate(
  prompt: ModelPrompt,
  signal: AbortSignal,
  input = settings,
  onText?: (content: string) => void,
) {
  const config = validateConfig(input)
  const { system, user, history = [], images = [] } = prompt
  if (images.length && !hasServer(config.engine)) throw new Error('读图需要支持视觉的模型。')
  assertRunning(signal)
  if (config.engine === 'local') throw new Error('请在 AI 设置中选择语言模型。')
  if (config.engine === 'apple') {
    const prior = history.map(({ role, content }) => (role === 'user' ? '提问' : '回答') + '\n' + content)
    const text = await transport(config, 'deviceModel', { system, user: [...prior, user].join('\n\n') }, signal)
    return cleanResult(text)
  }
  const stream = config.stream !== false && !!onText
  const body = JSON.stringify({
    model: config.model,
    stream,
    messages: [{ role: 'system', content: system }, ...history, imageMessage(config.engine, user, images)],
  })
  if (new TextEncoder().encode(body).length > (images.length ? 7_000_000 : 262144))
    throw new Error('请求过大，请缩小材料范围。')
  const parser = new ModelStream(config.engine, onText)
  let delivered = 0
  const push = (part: string) => {
    delivered += part.length
    parser.push(part)
  }
  const raw = await transport(config, 'model', { url: config.endpoint, body }, signal, stream ? push : undefined)
  assertRunning(signal)
  if (delivered < raw.length && stream) push(raw.slice(delivered))
  return cleanResult(parser.finish(raw))
}
export async function testModel(input: ModelConfig, signal: AbortSignal) {
  const result = await generate({ system: '只回复 OK 这两个字母。', user: '测试连接' }, signal, input, () => {})
  return result.length > 0
}
export async function assist(action: Action, node: Topic, input: string, signal: AbortSignal, config = settings) {
  assertRunning(signal)
  if ((action === 'map' || action === 'ask') && !input.trim()) throw new Error('请先输入内容。')
  if (config.engine === 'local') return cleanResult(offline(action, node, input))
  const result = await generate(
    prompts(action, node, input, config.engine === 'apple' ? 2300 : 12000),
    signal,
    config,
  )
  if (action === 'tasks' && /^无待办[。.]?$/.test(result)) throw new Error('材料中没有可提取的待办。')
  return result
}
