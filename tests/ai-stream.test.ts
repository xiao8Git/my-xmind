import { describe, expect, it, vi } from 'vitest'
import { ModelStream, visibleText } from '../src/io/model-stream'
import {
  cleanResult,
  defaultConfig,
  endpointFor,
  generate,
  listModels,
  modelChoices,
  setSettings,
  initialModel,
  validateConfig,
  type ModelConfig,
} from '../src/io/ai'
const config: ModelConfig = {
  engine: 'compatible',
  model: 'alpha',
  endpoint: 'https://provider.example/user/v1',
  key: 'only-in-memory',
}
const controller = () => new AbortController()
function response(parts: string[]) {
  const encoder = new TextEncoder()
  const bytes = encoder.encode(parts.join(''))
  const stream = new ReadableStream<Uint8Array>({
    start(output) {
      for (let start = 0; start < bytes.length; start += 4) output.enqueue(bytes.slice(start, start + 4))
      output.close()
    },
  })
  return new Response(stream, { status: 200 })
}
const chunk = (content: string) => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\r\n\r\n'
const prompt = { system: '测试', user: '地球' }
describe('语言模型连接', () => {
  it('兼容接口、LM Studio 实例、Ollama 标签只列出对话模型', () => {
    expect(
      modelChoices(
        'lmstudio',
        JSON.stringify({
          models: [
            { key: 'A', type: 'llm' },
            { key: 'B', type: 'llm', loaded_instances: [{ id: 'B:1' }] },
            { key: 'C', type: 'embedding' },
          ],
        }),
      ),
    ).toEqual([
      { name: 'B:1', loaded: true },
      { name: 'A', loaded: false },
    ])
    expect(
      modelChoices('compatible', JSON.stringify({ data: [{ id: 'text-embedding-3' }, { id: 'a' }, { id: 'a' }] })),
    ).toEqual([{ name: 'a', loaded: false }])
    expect(modelChoices('ollama', '{"models":[{"name":"local:latest"}]}')).toEqual([
      { name: 'local:latest', loaded: false },
    ])
  })
  it('兼容接口的列表请求不发送导图，禁止重定向与 Cookie', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{"data":[{"id":"x"}]}'))
    expect((await listModels(config, controller().signal))[0].name).toBe('x')
    expect(spy).toHaveBeenCalledWith(
      'https://provider.example/user/v1/models',
      expect.objectContaining({
        method: 'GET',
        redirect: 'error',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: { Authorization: 'Bearer only-in-memory' },
      }),
    )
    expect(spy.mock.calls[0][1]).not.toHaveProperty('body')
  })
  it('LM Studio 旧版可回退读取兼容列表', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('', { status: 404 }))
      .mockResolvedValueOnce(new Response('{"data":[{"id":"local"}]}'))
    const model = await listModels(defaultConfig('lmstudio'), controller().signal)
    expect(model[0].name).toBe('local')
    expect(spy.mock.calls.map((c) => c[0])).toEqual([
      'http://127.0.0.1:1234/api/v1/models',
      'http://127.0.0.1:1234/v1/models',
    ])
  })
  it('拒绝携带凭据的网址、明文远程地址、换行符和查询参数', () => {
    for (const url of [
      'https://user:p@server.org',
      'https://example.org?user=1',
      'https://server.org/#token',
      'http://localhost.example.org',
      'file:///a',
    ])
      expect(() => endpointFor('compatible', url)).toThrow()
    expect(() => validateConfig({ ...config, key: 'x\r\nx' })).toThrow()
    expect(endpointFor('compatible', 'http://[::1]:8080/v1')).toBe('http://[::1]:8080/v1/chat/completions')
    expect(endpointFor('ollama', 'http://localhost:11434/api/')).toBe('http://localhost:11434/api/chat')
    setSettings(config)
    expect(localStorage.getItem('zhitu-model-settings')).not.toContain(config.key)
    setSettings(initialModel)
  })
  it('解析任意字节边界的 SSE，过滤模型思考过程和单独的元信息', async () => {
    const seen: string[] = []
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        response([
          ': hello\r\n',
          'data: {"choices":[{"delta":{"reasoning_content":"private-text"}}]}\n',
          ...['<thi', 'nk>', 'private-text', '</thi', 'nk>', '# 极地', '探索 🌍'].map(chunk),
          'data: [DONE]\n\n',
        ]),
      )
    const previous = { role: 'user' as const, content: '继续' }
    const answer = await generate({ ...prompt, history: [previous] }, controller().signal, config, (t) =>
      seen.push(t),
    )
    expect(answer).toBe('# 极地探索 🌍')
    expect(seen.join('')).not.toMatch(/<thi|private-text/)
    expect(JSON.parse(spy.mock.calls[0][1]?.body as string)).toEqual({
      model: config.model,
      stream: true,
      messages: [{ role: 'system', content: '测试' }, previous, { role: 'user', content: '地球' }],
    })
    expect(visibleText('<think>未完成')).toBe('')
    expect(cleanResult('<thinking>x</thinking>~~~json\n{}\n~~~')).toBe('{}')
  })
  it('Ollama 分帧与非流式兼容服务', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        response(['{"message":{"content":"分"},"done":false}\n', '{"message":{"content":"支"},"done":true}\n']),
      )
      .mockResolvedValueOnce(new Response('{"choices":[{"message":{"content":"内容"}}]}'))
    const model = { ...defaultConfig('ollama'), model: 'local' }
    expect(await generate(prompt, controller().signal, model, () => {})).toBe('分支')
    expect(await generate(prompt, controller().signal, config, () => {})).toBe('内容')
    expect(spy.mock.calls[0][0]).toBe('http://127.0.0.1:11434/api/chat')
  })
  it('连接中断、输出截断、超限不允许应用到导图', async () => {
    const parser = new ModelStream('compatible')
    parser.push(chunk('- 文本'))
    expect(() => parser.finish('')).toThrow('中断')
    expect(() =>
      new ModelStream('compatible').finish('{"choices":[{"message":{"content":"a"},"finish_reason":"length"}]}'),
    ).toThrow('上限')
    for (const reason of ['content_filter', 'tool_calls', 'function_call', 'safety', 'max_tokens']) {
      const value = { choices: [{ message: { content: '只返回部分' }, finish_reason: reason }] }
      expect(() => new ModelStream('compatible').finish(JSON.stringify(value))).toThrow()
      expect(() => new ModelStream('compatible').push('data: ' + JSON.stringify(value) + '\n')).toThrow()
    }
    expect(() => new ModelStream('ollama').finish('{"message":{"content":"未结束"},"done":false}')).toThrow('中断')
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('too much', { headers: { 'content-length': '3000000' } }))
    await expect(generate(prompt, controller().signal, config)).rejects.toThrow('过大')
    const ac = controller()
    ac.abort()
    await expect(generate(prompt, ac.signal, config)).rejects.toMatchObject({ name: 'AbortError' })
    expect(spy).toHaveBeenCalledTimes(1)
  })
  it('停止生成会取消实际请求', async () => {
    const ac = controller()
    let ended = false
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
      (_, options) =>
        new Promise((_, reject) => {
          options!.signal!.addEventListener('abort', () => {
            ended = true
            reject(new Error('cancelled'))
          })
        }),
    )
    const work = generate(prompt, ac.signal, config)
    ac.abort()
    await expect(work).rejects.toMatchObject({ name: 'AbortError' })
    expect(ended).toBe(true)
  })
})
