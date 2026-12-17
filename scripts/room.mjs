import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
const room = spawn('go', ['run', '.', '--web', resolve('release/枝图.html'), ...process.argv.slice(2)], {
  cwd: 'collab',
  stdio: 'inherit',
})
room.on('error', (err) => {
  console.error(err.message)
  process.exitCode = 1
})
room.on('exit', (code) => {
  process.exitCode = code ?? 0
})
