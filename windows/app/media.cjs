'use strict'
const path = require('node:path')
const { spawn } = require('node:child_process')
const { mb, readBase64 } = require('./storage.cjs')

function run(resources, tool, args, input, signal, cap = 2 * mb) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(path.join(resources, tool), args, {
      cwd: resources,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
      signal,
    })
    const chunks = []
    let size = 0
    child.once('error', reject)
    child.stdin.on('error', () => {})
    child.stdout.on('data', (data) => {
      size += data.length
      if (size > cap) {
        child.kill()
        reject(Error('媒体输出过大。'))
        return
      }
      chunks.push(data)
    })
    child.once('close', (code) => {
      if (code === 0) resolve(Buffer.concat(chunks))
      else if (tool === 'zhitu-speech.exe' && [3, 4].includes(code))
        reject(Error('未识别到语音，请核对音量和语言。'))
      else if (code === 7) reject(Error('当前系统没有可用的文字识别语言，请在 Windows 语言设置中添加。'))
      else reject(Error('无法处理此媒体，请检查文件格式和系统语言组件。'))
    })
    child.stdin.end(input)
  })
}
function stamp(n) {
  return [Math.floor(n / 6000), Math.floor(n / 100) % 60, n % 100]
    .map((x) => String(x).padStart(2, '0'))
    .join(':')
    .replace(/:(\d\d)$/, '.$1')
}
function transcript(raw, timed) {
  const text = raw
    .trim()
    .split(/\r?\n/)
    .flatMap((line) => {
      const m = /^(\d+)\t(\d+)\t(.+)/.exec(line)
      if (!m || !m[3].trim() || Number(m[1]) >= 180100) return []
      const start = Number(m[1]),
        end = Math.min(180100, Math.max(start + 1, Number(m[2])))
      return [(timed ? '[' + stamp(start) + ' → ' + stamp(end) + '] ' : '') + m[3].trim()]
    })
    .join('\n')
  if (!text) throw Error('录音中没有可识别的语音。')
  return clip(text)
}
function clip(text) {
  return { text: text.slice(0, 120000).replace(/[\ud800-\udbff]$/, ''), partial: text.length > 120000 }
}
async function media(resources, request, signal) {
  if (request.action === 'transcribe') {
    if (!['auto', 'zh', 'en', 'ja', 'ko', 'fr', 'de', 'es', 'pt', 'it', 'ru'].includes(request.language))
      throw Error('请选择支持的语音语言。')
    const pcm = request.pcm
    if (
      !(pcm instanceof Uint8Array) ||
      pcm.byteLength < 32000 ||
      pcm.byteLength > 1801 * 64000 ||
      pcm.byteLength % 4
    )
      throw Error('音频应在半秒到 30 分钟之间。')
    const result = await run(
      resources,
      'zhitu-speech.exe',
      ['ggml-small-q5_1.bin', '-', request.language],
      pcm,
      signal,
    )
    return transcript(result.toString('utf8'), request.timed === true)
  }
  if (request.action === 'extractText') {
    const image = readBase64(request.image, 48 * mb)
    const result = await run(resources, 'zhitu-media.exe', ['ocr'], image, signal)
    return clip(result.toString('utf8').trim())
  }
  if (request.action === 'synthesize') {
    if (typeof request.text !== 'string' || !request.text.trim() || request.text.length > 4500)
      throw Error('请缩短单页讲解。')
    const language = ['zh', 'ja', 'en'].includes(request.language) ? request.language : 'auto'
    const result = await run(
      resources,
      'zhitu-media.exe',
      ['speak', language],
      Buffer.from(request.text),
      signal,
      28 * mb,
    )
    return result.toString('base64')
  }
  throw Error('不支持此媒体。')
}
module.exports = { media, transcript }
