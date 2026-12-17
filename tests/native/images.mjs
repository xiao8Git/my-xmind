// A temporary loopback image service. Nothing is uploaded to any image provider.
import http from 'node:http'
import { spawn } from 'node:child_process'
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
let served = false
const server = http.createServer(async (req, res) => {
  let body = ''
  for await (const data of req) {
    body += data
    if (body.length > 32000) {
      res.writeHead(413)
      res.end()
      return
    }
  }
  const expected = JSON.stringify({ model: 'test-image', prompt: '测试配图', n: 1, size: '1024x1024' })
  if (
    req.url !== '/v1/images/generations' ||
    req.method !== 'POST' ||
    req.headers.authorization ||
    req.headers.cookie ||
    body !== expected ||
    served
  ) {
    res.writeHead(400)
    res.end()
    return
  }
  served = true
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify({ data: [{ b64_json: png }] }))
})
server.listen(0, '127.0.0.1', () => {
  const app = spawn('.cache/Check.app/Contents/MacOS/Zhitu', [], {
    stdio: 'inherit',
    env: { ...process.env, ZHITU_TEST_ART_PORT: String(server.address().port) },
  })
  app.once('exit', (code) => {
    server.close()
    process.exitCode = code === 0 && served ? 0 : 1
  })
})
