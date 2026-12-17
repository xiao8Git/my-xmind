import type { Engine } from '../core/assistant'

// Only display final-answer tokens. Some reasoners return separate reasoning
// fields, others wrap a prelude in <think>, even across transport chunks.
export function visibleText(raw: string) {
  const text = raw.replace(/<think(?:ing)?\b[^>]*>[\s\S]*?(?:<\/think(?:ing)?>|$)/gi, '')
  const lt = text.lastIndexOf('<')
  if (lt >= 0 && /^<[^>]*$/.test(text.slice(lt)) && '<thinking>'.startsWith(text.slice(lt).toLowerCase()))
    return text.slice(0, lt)
  return text
}
type Frame = {
  error?: unknown
  message?: { content?: unknown }
  done?: boolean
  done_reason?: string
  choices?: { message?: { content?: unknown }; delta?: { content?: unknown }; finish_reason?: string }[]
}
export function replyText(engine: Engine, result: unknown) {
  const data = result as Frame
  const content = engine === 'ollama' ? data?.message?.content : data?.choices?.[0]?.message?.content
  if (typeof content !== 'string' || !content.trim()) throw new Error('服务没有返回文本，请检查模型和接口类型。')
  return content
}
function validateFrame(frame: Frame | null | undefined, whole = false) {
  if (!frame || typeof frame !== 'object') throw invalid()
  if (frame.error) throw new Error('生成过程中模型服务返回错误，请更换模型或缩短内容后重试。')
  if (whole && frame.done === false) throw new Error('模型连接中断，未收到完整回复。请重新生成。')
  const reason = frame.choices?.[0]?.finish_reason ?? frame.done_reason
  if (reason === 'length' || reason === 'max_tokens')
    throw new Error('模型达到输出上限，回复不完整。请缩小范围或减少层级后重试。')
  if (reason === 'content_filter' || reason === 'safety')
    throw new Error('模型服务没有提供完整的回复，请修改输入后重试。')
  if (reason === 'function_call' || reason === 'tool_calls')
    throw new Error('模型请求调用外部工具，已停止本次生成。')
}
function invalid() {
  return new Error('服务返回了无法识别的内容，请检查接口地址和模型。')
}
export function frameJSON(raw: string) {
  try {
    return JSON.parse(raw)
  } catch {
    throw invalid()
  }
}
export class ModelStream {
  private pending = ''
  private answer = ''
  private frames = 0
  private ended = false
  private last = ''
  private lastUpdate = 0
  constructor(
    private engine: Engine,
    private display?: (text: string) => void,
  ) {}
  private accept(line: string) {
    if (!line) return
    const ollama = this.engine === 'ollama'
    if (!ollama && !line.startsWith('data:')) return
    if (ollama && !line.startsWith('{')) return
    const payload = (ollama ? line : line.slice(5)).trim()
    if (payload === '[DONE]') {
      this.ended = true
      return
    }
    if (!payload) return
    const frame = frameJSON(payload) as Frame
    validateFrame(frame)
    this.frames++
    const choice = frame.choices?.[0]
    if (frame.done || choice?.finish_reason) this.ended = true
    const value = ollama ? frame.message?.content : (choice?.delta?.content ?? choice?.message?.content)
    if (typeof value === 'string') this.answer += value
    if (this.answer.length > 150000) throw new Error('模型输出过长，请缩小范围后重试。')
  }
  private report(force: boolean) {
    if (!this.display || (!force && Date.now() - this.lastUpdate < 55)) return
    const visible = visibleText(this.answer).trimStart()
    if (this.last !== visible) this.display(visible)
    this.lastUpdate = Date.now()
    this.last = visible
  }
  push(value: string) {
    this.pending += value
    const lines = this.pending.split('\n')
    this.pending = lines.pop()!
    for (const line of lines) this.accept(line.trim())
    this.report(false)
  }
  finish(raw: string) {
    // Some compatible services ignore stream and return a single JSON object.
    if (!this.frames && raw.trimStart().startsWith('{')) {
      const frame = frameJSON(raw) as Frame
      validateFrame(frame, true)
      return replyText(this.engine, frame)
    }
    if (this.pending) this.accept(this.pending.trim())
    if (!this.frames) throw invalid()
    if (!this.ended) throw new Error('模型连接中断，未收到完整回复。请重新生成。')
    this.report(true)
    return this.answer
  }
}
