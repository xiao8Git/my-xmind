// Smoke-test the actual CPU model loaded over a PCM pipe and the Windows
// language components. No network, microphone, or user-supplied media.
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const dir = resolve('.cache/windows/Zhitu/resources')
const helper = (name, args, input) => {
  const result = spawnSync(join(dir, name + '.exe'), args, {
    input,
    windowsHide: true,
    timeout: 170000,
    cwd: dir,
    maxBuffer: 30 * 1024 * 1024,
  })
  if (result.error) throw result.error
  return result
}
const voice = helper(
  'zhitu-media',
  ['speak', 'en'],
  Buffer.from('The book club will meet on Friday morning. Please bring a notebook.'),
)
let audio
if (voice.status === 0) {
  const data = voice.stdout
  assert.equal(data.toString('ascii', 0, 4), 'RIFF')
  const format = data.indexOf('fmt ') + 8
  const chunk = data.indexOf('data', format)
  assert.ok(format > 7 && chunk > format)
  const rate = data.readUInt32LE(format + 4)
  const width = data.readUInt16LE(format + 12)
  assert.equal(data.readUInt16LE(format + 14), 16)
  audio = new Float32Array(Math.floor((((data.length - chunk - 8) / width) * 16000) / rate))
  for (let i = 0; i < audio.length; i++)
    audio[i] = data.readInt16LE(chunk + 8 + Math.floor((i * rate) / 16000) * width) / 32768
  console.log('PASS   Windows synthesized a WAV stream for the sample.')
} else {
  assert.equal(voice.status, 5, 'Cannot start Windows media helper')
  console.log('::warning::No Windows speech synthesis voice available. Testing ASR with a generated signal.')
  audio = Float32Array.from({ length: 32000 }, (_, i) => Math.sin(i * 0.25) * 0.05)
}
const speech = helper('zhitu-speech', ['ggml-small-q5_1.bin', '-', 'en'], Buffer.from(audio.buffer))
if (voice.status === 0) {
  assert.equal(speech.status, 0, speech.stderr.toString().slice(-520))
  assert.match(speech.stdout.toString(), /\d+\t\d+\t[^\r\n]*(book|friday|notebook|club)/i)
} else assert.ok([0, 4].includes(speech.status), speech.stderr.toString().slice(-520))
console.log('PASS   Bundled whisper.cpp model accepted 16 kHz PCM.')
const render = spawnSync('pwsh.exe', [
  '-NoLogo',
  '-NoProfile',
  '-NonInteractive',
  '-Command',
  [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Drawing',
    '$image=[Drawing.Bitmap]::new(950,200)',
    '$g=[Drawing.Graphics]::FromImage($image)',
    '$g.Clear([Drawing.Color]::White)',
    "$g.DrawString('Zhitu Project 528',[Drawing.Font]::new('Arial',58),[Drawing.Brushes]::Black,32,32)",
    "$image.Save((Join-Path $PWD '.cache\\windows\\ocr.png'),[Drawing.Imaging.ImageFormat]::Png)",
    '$g.Dispose()',
    '$image.Dispose()',
  ].join(';'),
])
assert.equal(render.status, 0, render.stderr.toString())
const ocr = helper('zhitu-media', ['ocr'], readFileSync('.cache/windows/ocr.png'))
if (ocr.status === 7) console.log('::warning::No Windows OCR language pack is installed on this runner.')
else {
  assert.equal(ocr.status, 0, ocr.stderr.toString())
  assert.match(ocr.stdout.toString(), /528/)
  console.log('PASS   Windows recognized text in a synthetic picture.')
}
