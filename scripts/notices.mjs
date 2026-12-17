import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
const read = (path) => readFile(path, 'utf8')
const line = '─'.repeat(52)
export async function notices() {
  const packages = JSON.parse(await read('dist/packages.json'))
  if (!packages.includes('node_modules/react')) throw new Error('Missing Vite package inventory')
  // JSZip also contains a bundled copy of its browser dependencies.
  const extra = [
    'readable-stream',
    'core-util-is',
    'isarray',
    'inherits',
    'process-nextick-args',
    'safe-buffer',
    'string_decoder',
    'util-deprecate',
    'lie',
    'immediate',
    'setimmediate',
  ]
  const inventory = [...new Set([...packages, ...extra.map((s) => 'node_modules/' + s)])].sort()
  const content = [
    '枝图 · 第三方组件及许可\n\nZhitu includes or depends on the following open-source packages. Credits and license texts are provided below. JSZip is used under the MIT license.',
  ]
  for (const dir of inventory) {
    const meta = JSON.parse(await read(join(dir, 'package.json')))
    const files = (await readdir(dir)).filter((k) => /^(?:licen[cs]e|copyrightnotice|notice)(\..*)?$/i.test(k))
    let license = (await Promise.all(files.map((f) => read(join(dir, f))))).join('\n').trim()
    if (meta.name === 'jszip') license = license.split('\nGPL version 3')[0]
    if (meta.name === 'isarray') license = (await read(join(dir, 'README.md'))).split('## License').at(-1)
    if (meta.name === '@mathjax/mathjax-tex-font')
      license =
        'Copyright (c) 2022, MathJax, Inc. (www.mathjax.org)\nApache License 2.0. See @mathjax/src license below.'
    if (meta.name === 'pdfjs-dist')
      license += '\n\nAdobe CMap resources\n' + (await read(join(dir, 'cmaps/LICENSE')))
    if (!license) throw new Error('Missing notice for ' + dir)
    content.push(
      meta.name +
        ' ' +
        meta.version +
        '   ' +
        meta.license +
        '\nhttps://www.npmjs.com/package/' +
        meta.name +
        '\n\n' +
        license.trim(),
    )
  }
  content.push(
    'Go runtime and standard library (desktop collaboration helper)\nhttps://go.dev\n\n' +
      (await read('mac/Go-LICENSE.txt')),
  )
  content.push(
    'whisper.cpp v1.9.6 (desktop local transcription helper)\nhttps://github.com/ggml-org/whisper.cpp/tree/v1.9.6\n\n' +
      (await read('mac/WhisperCpp-LICENSE.txt')),
    'Whisper Small multilingual model, quantized Q5_1 (desktop)\nhttps://github.com/openai/whisper\nhttps://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-small-q5_1.bin\n\n' +
      (await read('mac/WhisperModel-LICENSE.txt')),
  )
  return content.join('\n\n' + line + '\n\n') + '\n'
}
