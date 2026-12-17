import { expect, it } from 'vitest'
import { newDoc, newTopic, setStyle } from '../src/core/model'
import { insert, children } from '../src/core/tree'
import { Editor } from '../src/core/editor'
import { layout } from '../src/view/layout'
import { readXmind, writeXmind } from '../src/io/xmind'
import { decode, unpack } from '../src/io/archive'
it('applies an Xmind theme to the map and topic roles while preserving explicit overrides and raw theme records', () => {
  const doc = newDoc('外部风格'),
    sheet = doc.sheets[0]
  delete sheet.zt
  const root = sheet.rootTopic,
    branch = newTopic('主要'),
    second = newTopic('第二个'),
    leaf = newTopic('子集')
  insert(root, [branch, second])
  insert(branch, [leaf])
  sheet.theme = {
    id: 'native',
    title: '原始风格',
    map: { properties: { 'multi-line-colors': '#448833 #2244AA', 'svg:fill': '#F6FAFF' } },
    centralTopic: { properties: { 'fo:font-family': 'Georgia', 'svg:fill': '#483FB5', 'fo:font-size': '30pt' } },
    mainTopic: {
      properties: { 'svg:fill': 'none', 'shape-class': 'org.xmind.topicShape.underline', 'fo:color': '#2244AA' },
    },
    subTopic: { properties: { 'fo:font-size': '12pt', 'fo:color': '#2244AA' } },
    unsupportedRole: { properties: { 'future-key': 'untouched' } },
  }
  setStyle(leaf, { 'fo:color': '#FF2040' })
  const original = JSON.stringify(sheet.theme)
  const read = readXmind(writeXmind(doc), '导入.xmind').sheets[0]
  const view = layout(read)
  expect(view.background).toBe('#F6FAFF')
  expect(view.lookup.get(root.id)?.look).toMatchObject({ size: 30, fill: '#483FB5' })
  expect(view.lookup.get(root.id)?.look.font).toContain('Georgia')
  expect(view.lookup.get(branch.id)?.look).toMatchObject({ line: '#448833', fill: 'none', shape: 'line' })
  expect(view.lookup.get(second.id)?.look.line).toBe('#2244AA')
  expect(view.lookup.get(leaf.id)?.look).toMatchObject({ size: 12, text: '#FF2040' })
  expect(JSON.stringify(read.theme)).toBe(original)
  expect(children(read.rootTopic)[0].style).toBeUndefined()
})
it('stores a global font, custom palette and pasted formatting in a normal editable Xmind file', () => {
  const doc = newDoc(),
    root = doc.sheets[0].rootTopic
  const a = newTopic('源主题'),
    b = newTopic('目标主题')
  insert(root, [a, b])
  const editor = new Editor(doc)
  editor.setDesign({ centerColor: '#102090', branchColors: ['#AA5544', '#00AA55'], font: 'Arial' })
  editor.select([a.id])
  editor.format({ 'fo:font-style': 'italic', 'border-line-width': '3pt' })
  editor.copyFormat()
  editor.select([b.id])
  editor.pasteFormat()
  expect(editor.node.style?.properties).toMatchObject({
    'fo:font-style': 'italic',
    'line-color': '#AA5544',
    'border-line-width': '3pt',
  })
  const bytes = writeXmind(editor.get().doc)
  const raw = JSON.parse(decode(unpack(bytes)['content.json']))[0]
  expect(raw.rootTopic.style.properties).toMatchObject({ 'fo:font-family': 'Arial', 'svg:fill': '#102090' })
  expect(layout(readXmind(bytes, '导出.xmind').sheets[0]).lookup.get(b.id)?.look.italic).toBe(true)
  editor.history()
  expect(editor.node.style).toBeUndefined()
})
