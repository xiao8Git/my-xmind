import { fromBase64, toBase64 } from '../io/assets'
import { runTool } from './workbook'
import { type Params, toolList, validateCall } from './tools'

// This page is loaded only by the agent's non-persistent WebKit instance.
// It has no file, network, editor or native message bridge. The process
// supplies one file's bytes per operation and persists only verified results.
function invoke(name: string, args: Params, readOnly: boolean, data?: string, revision?: string) {
  try {
    if (name === 'catalog') return JSON.stringify({ data: { tools: toolList(readOnly) } })
    if (name === 'list') {
      validateCall(name, args, readOnly)
      return JSON.stringify({ data: {} })
    }
    const result = runTool(
      name,
      args,
      data && revision ? { bytes: fromBase64(data), revision } : undefined,
      readOnly,
    )
    return JSON.stringify({ data: result.data, archive: result.archive ? toBase64(result.archive) : undefined })
  } catch (err) {
    return JSON.stringify({ error: err instanceof Error ? err.message.slice(0, 1000) : '导图处理失败。' })
  }
}
Object.defineProperty(window, 'zhituInvoke', { value: invoke })
