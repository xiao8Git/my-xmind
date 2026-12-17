// Avoid shell-specific environment variable syntax in npm scripts.
import { spawnSync } from 'node:child_process'

const result = spawnSync(process.execPath, [process.env.npm_execpath, 'run', 'test:examples'], {
  env: { ...process.env, WRITE_EXAMPLES: '1' },
  stdio: 'inherit',
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
