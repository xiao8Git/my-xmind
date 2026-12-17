import { build } from 'vite'
import { writeFile, mkdir } from 'node:fs/promises'

// Ship the editor's actual readers, patchers and validators as a private
// entry point, without booting the GUI, model adapters or user preferences.
const result = await build({
  configFile: false,
  logLevel: 'error',
  build: {
    target: 'es2022',
    write: false,
    minify: 'esbuild',
    modulePreload: false,
    rollupOptions: { input: 'src/agent/entry.ts', output: { format: 'iife', inlineDynamicImports: true } },
  },
})
const chunks = result.output.filter((c) => c.type === 'chunk')
if (chunks.length !== 1 || chunks[0].imports.length) throw Error('Agent must be self-contained.')
const code = chunks[0].code.replace(/<\/script/gi, '<\\/script')
const html =
  "<!DOCTYPE html><meta charset=\"UTF-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'\"><script>" +
  code +
  '</script>'
await mkdir('.cache/agent', { recursive: true })
await writeFile('.cache/agent/Agent.html', html)
const { readFile } = await import('node:fs/promises')
const version = JSON.parse(await readFile('package.json', 'utf8')).version
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Invalid version')
await writeFile('.cache/agent/Version.swift', 'let agentVersion = ' + JSON.stringify(version) + '\n')
console.log('Built local agent resources', Buffer.byteLength(html))
