import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { notices } from './notices.mjs'

const html = await readFile('dist/index.html', 'utf8')
const asset = async (match) => {
  if (!match) throw new Error('Missing asset')
  return readFile(join('dist', match[1]), 'utf8')
}
const script = /<script[^>]*src="([^"]+)"[^>]*><\/script>/
const style = /<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/
const js = await asset(html.match(script))
const css = await asset(html.match(style))
const licenses = await notices()
const legal =
  '<template id="third-party-notices">' +
  licenses.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') +
  '</template>'
const page = html
  .replace(style, () => '<style>' + css + '</style>')
  .replace(script, '')
  .replace(
    '</head>',
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; connect-src http: https:; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; worker-src blob:; object-src 'none'; base-uri 'none'; form-action 'none'\"></head>",
  )
  .replace(
    '</body>',
    () => legal + '<script type="module">' + js.replace(/<\/script/gi, '<\\/script') + '</script></body>',
  )
const target = process.env.ZHITU_STAGE === '1' ? '.cache/preview' : 'release'
await mkdir(target, { recursive: true })
await writeFile(join(target, '枝图.html'), page)
await writeFile(join(target, '使用说明.html'), await readFile('dist/使用说明.html'))
await writeFile(join(target, '第三方许可.txt'), licenses)
await writeFile('dist/第三方许可.txt', licenses)
console.log('Built standalone ' + target + '/枝图.html')
