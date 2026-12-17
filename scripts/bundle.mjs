import { readFile, writeFile } from 'node:fs/promises'
import { zipSync, unzipSync } from 'fflate'

const targets = [
  '枝图.html',
  '使用说明.html',
  'AI生成示例.xmind',
  'AI配图示例.xmind',
  'AI整理示例.xmind',
  'AI任务更新示例.xmind',
  '读书会示例.xmind',
  '读书会示例-XMind8.xmind',
  '第三方许可.txt',
]
const files = Object.fromEntries(
  await Promise.all(targets.map(async (name) => ['枝图离线版/' + name, await readFile('release/' + name)])),
)
const zip = zipSync(files, { level: 7 })
const contents = unzipSync(zip)
for (const [key, bytes] of Object.entries(files)) {
  if (!bytes.equals(contents[key])) throw new Error('打包校验失败 ' + key)
}
await writeFile('release/枝图-离线版.zip', zip)
console.log('已校验枝图离线版，包含 ' + targets.length + ' 个文件。')
