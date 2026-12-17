import { pdfResources } from './scripts/pdf-data'
import { handbook } from './scripts/handbook'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  base: './',
  plugins: [
    react(),
    handbook(),
    pdfResources(),
    {
      name: 'license-inventory',
      apply: 'build',
      generateBundle(_, bundle) {
        const paths = new Set<string>()
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk') continue
          for (const [module, meta] of Object.entries(chunk.modules)) {
            if (!meta.renderedLength) continue
            const path = module.replaceAll('\\', '/')
            const at = path.indexOf('/node_modules/')
            if (at < 0) continue
            const dir = path.slice(at + 1).match(/^(?:node_modules\/(?:@[^/]+\/)?[^/]+\/?)+/)?.[0]
            if (dir) paths.add(dir.replace(/\/$/, ''))
          }
        }
        this.emitFile({ type: 'asset', fileName: 'packages.json', source: JSON.stringify([...paths].sort()) })
      },
    },
  ],
  resolve: { alias: { '#default-font/svg/default.js': '@mathjax/mathjax-tex-font/js/svg/default.js' } },
  build: {
    target: 'es2022',
    cssCodeSplit: false,
    rollupOptions: { output: { inlineDynamicImports: true } },
    // The distributable deliberately embeds the editor, converters and TeX
    // vector font for use on an offline file:// URL in a single web view.
    chunkSizeWarningLimit: 6400,
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
    restoreMocks: true,
  },
})
