import { readdirSync, readFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { type Plugin, transformWithEsbuild } from 'vite'

// The single-file build cannot resolve relative resources on file://. Bundle
// the actual Mozilla worker and the complete set of CJK character maps.
export function pdfResources(): Plugin {
  const module = 'virtual:pdf-resources'
  return {
    name: 'zhitu-offline-pdf',
    resolveId(name) {
      if (name === module) return '\0' + module
    },
    async load(name) {
      if (name !== '\0' + module) return
      const root = 'node_modules/pdfjs-dist/'
      const packed = (path: string) => deflateSync(readFileSync(root + path), { level: 9 }).toString('base64')
      const cmaps = Object.fromEntries(
        readdirSync(root + 'cmaps')
          .sort()
          .filter((n) => n.endsWith('.bcmap'))
          .map((n) => [n, packed('cmaps/' + n)]),
      )
      // Chrome rejects a module worker loaded from a file://-origin blob in
      // offline mode. Bundle as a classic worker without any imports at startup.
      const nameOfWorker = root + 'legacy/build/pdf.worker.min.mjs'
      const { code } = await transformWithEsbuild(readFileSync(nameOfWorker, 'utf8'), nameOfWorker, {
        format: 'iife',
        target: 'es2022',
        minify: true,
        legalComments: 'inline',
        sourcemap: false,
        define: { 'import.meta.url': 'self.location.href' },
      })
      const worker = deflateSync(code, { level: 9 }).toString('base64')
      return 'export const maps=' + JSON.stringify(cmaps) + '\nexport const worker=' + JSON.stringify(worker)
    },
  }
}
