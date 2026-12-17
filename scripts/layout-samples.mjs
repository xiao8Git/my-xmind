import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { zipSync, unzipSync, strToU8 } from 'fflate'
import { randomBytes } from 'node:crypto'
mkdirSync('.cache/fixtures', { recursive: true })
const original = unzipSync(readFileSync('tests/fixtures/xmind-embed-viewer/test-1.xmind'))
const id = () => randomBytes(13).toString('hex')
const build = (title, mode, items = []) => ({
  id: id(),
  title,
  class: 'topic',
  structureClass: mode ? 'org.xmind.ui.' + mode : undefined,
  ...(items.length ? { children: { attached: items } } : {}),
})
const write = (node, name) => {
  const s = JSON.parse(new TextDecoder().decode(original['content.json']))[0]
  s.rootTopic = node
  s.title = '结构'
  const content = {
    'content.json': strToU8(JSON.stringify([s])),
    'metadata.json': original['metadata.json'],
    'resources/diagram.svg': strToU8(
      '<svg xmlns="http://www.w3.org/2000/svg" width="150" height="65" viewBox="0 0 150 65"><path d="M5 30H145" fill="none" stroke="#26325a" stroke-width="4"/><circle cx="30" cy="30" r="25" fill="#038c87"/><circle cx="116" cy="30" r="25" fill="#494ada"/></svg>',
    ),
  }
  content['manifest.json'] = strToU8(
    JSON.stringify({ 'file-entries': Object.fromEntries(Object.keys(content).map((k) => [k, {}])) }),
  )
  writeFileSync('.cache/fixtures/' + name + '.xmind', zipSync(content))
}
const labels = '甲乙丙'
const variant = (key, i) =>
  build(
    i + 1 + ' ' + key,
    key,
    [...labels].map((t, j) => build(t, '', j === 0 ? [build('测试')] : [])),
  )
write(
  build(
    '分支方向',
    'map.anticlockwise',
    ['tree.left', 'brace.left', 'logic.left', 'tree.right', 'brace.right', 'logic.right'].map(variant),
  ),
  '枝图结构方向',
)
const items = Array.from({ length: 3 }, (_, i) =>
  build(
    '组 ' + (i + 1),
    '',
    [...labels].map((t) => build(i + 1 + t)),
  ),
)
items[1].children.attached[1].image = { src: 'xap:resources/diagram.svg', width: 110, height: 48 }
for (const [type, key] of [
  ['矩阵', 'spreadsheet'],
  ['网格', 'grid'],
  ['树型表格', 'treetable'],
  ['鱼骨', 'fishbone.rightHeaded'],
  ['时序', 'timeline.horizontal'],
  ['列矩阵', 'spreadsheet.column'],
  ['正向时间轴', 'timeline.horizontal.down'],
]) {
  write(build(type, key, items), '枝图' + type + '方向')
}

for (const [type, key] of [
  ['逆序', 'map.anticlockwise'],
  ['左括号', 'brace.left'],
  ['竖向', 'timeline.vertical'],
  ['左树', 'tree.left'],
]) {
  write(build(type, key, items), '枝图' + type + '方向')
}
