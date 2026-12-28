import { packager } from '@electron/packager'
import { flipFuses, getCurrentFuseWire, FuseVersion, FuseV1Options as Fuse, FuseState } from '@electron/fuses'
import { copyFile, cp, mkdir, readFile, writeFile, mkdtemp, rename } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const root = fileURLToPath(new URL('../', import.meta.url))
process.chdir(root)
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const tools = JSON.parse(await readFile('windows/package.json', 'utf8'))
const electronVersion = tools.devDependencies.electron
assert.match(version, /^\d+\.\d+\.\d+$/)
assert.match(electronVersion, /^\d+\.\d+\.\d+$/)
const build = resolve('.cache/windows')
await mkdir(build, { recursive: true })
const stage = await mkdtemp(join(build, 'pack-'))
const src = join(stage, 'app')
await cp('windows/app', src, { recursive: true })
await writeFile(
  join(src, 'package.json'),
  JSON.stringify({
    name: 'zhitu',
    productName: '枝图',
    version,
    description: '枝图思维导图编辑器',
    main: 'main.cjs',
    private: true,
  }),
)
const assets = resolve(build, 'resources')
const files = [
  'index.html',
  'Agent.html',
  'zhitu-room.exe',
  'zhitu-agent.exe',
  'zhitu-update.exe',
  'zhitu-speech.exe',
  'zhitu-media.exe',
  'ggml-small-q5_1.bin',
]
const sha = async (file) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex')
const manifest = Object.fromEntries(
  await Promise.all(files.map(async (name) => [name, await sha(join(assets, name))])),
)
assert.equal(manifest['ggml-small-q5_1.bin'], 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb')
await writeFile(join(src, 'integrity.json'), JSON.stringify(manifest))
const checksums = JSON.parse(await readFile('windows/node_modules/electron/checksums.json', 'utf8'))
const [folder] = await packager({
  dir: src,
  platform: 'win32',
  arch: 'x64',
  out: stage,
  name: 'Zhitu',
  executableName: 'Zhitu',
  appVersion: version,
  icon: resolve('windows/zhitu.ico'),
  electronVersion,
  asar: true,
  prune: false,
  download: { checksums, cacheRoot: process.env.electron_config_cache },
  win32metadata: {
    CompanyName: 'Zhitu',
    ProductName: '枝图',
    FileDescription: '枝图 · 思维导图编辑器',
    InternalName: 'Zhitu',
  },
  extraResource: files.map((name) => join(assets, name)),
})
const exe = join(folder, 'Zhitu.exe')
const flags = {
  [Fuse.RunAsNode]: false,
  [Fuse.EnableCookieEncryption]: true,
  [Fuse.EnableNodeOptionsEnvironmentVariable]: false,
  [Fuse.EnableNodeCliInspectArguments]: false,
  [Fuse.EnableEmbeddedAsarIntegrityValidation]: true,
  [Fuse.OnlyLoadAppFromAsar]: true,
  [Fuse.GrantFileProtocolExtraPrivileges]: false,
}
await flipFuses(exe, { version: FuseVersion.V1, ...flags })
const settings = await getCurrentFuseWire(exe)
for (const [key, on] of Object.entries(flags))
  assert.equal(settings[key], on ? FuseState.ENABLE : FuseState.DISABLE)
for (const name of files) assert.equal(await sha(join(folder, 'resources', name)), manifest[name])
for (const name of ['使用说明.html', '第三方许可.txt']) await copyFile('release/' + name, join(folder, name))
const examples = join(folder, '示例导图')
await mkdir(examples)
for (const file of [
  'AI任务更新示例',
  'AI整理示例',
  'AI配图示例',
  'AI生成示例',
  '读书会示例',
  '读书会示例-XMind8',
]) {
  await copyFile('release/' + file + '.xmind', join(examples, file + '.xmind'))
}
const out = join(build, 'Zhitu')
try {
  await rename(out, join(stage, 'previous'))
} catch (e) {
  if (e.code !== 'ENOENT') throw e
}
await rename(folder, out)
console.log('Windows x64', version, 'Electron', electronVersion, 'packaged with verified resources and fuses.')
