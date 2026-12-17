import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { it, expect, vi } from 'vitest'
import { Recovery } from '../src/ui/Recovery'
import { editor } from '../src/core/editor'
import { newDoc } from '../src/core/model'
import { readXmind } from '../src/io/xmind'
import { download } from '../src/io/bridge'

vi.mock('../src/io/bridge', () => ({ download: vi.fn(async () => ({ name: '恢复副本.xmind' })) }))
it('当画布抛出错误时可另存没有缩略图的有效副本，并切到大纲继续编辑', async () => {
  const element = document.createElement('div')
  const root = createRoot(element, { onCaughtError: () => {} })
  editor.open(newDoc('学期计划'))
  editor.add('child', undefined, '夏令营报名')
  const before = editor.get().doc
  function BrokenMap() {
    if (editor.get().view === 'map') throw new Error('Rendering failed')
    return createElement('div', {}, '大纲已就绪')
  }
  flushSync(() => root.render(createElement(Recovery, { children: createElement(BrokenMap) })))
  const [save, outline] = Array.from(element.querySelectorAll('button'))
  expect(element.textContent).toContain('暂时无法显示')
  save.click()
  await vi.waitFor(() => expect(element.textContent).toContain('已导出恢复副本'))
  const args = vi.mocked(download).mock.calls[0]
  const [name, bytes] = args
  expect(name).toBe('学期计划-恢复副本.xmind')
  expect(args.length).toBe(2)
  const doc = readXmind(bytes, name)
  expect(doc.sheets[0].rootTopic.children?.attached?.[0].title).toBe('夏令营报名')
  flushSync(() => outline.click())
  expect(element.textContent).toBe('大纲已就绪')
  expect(editor.get().doc).toBe(before)
  root.unmount()
})
