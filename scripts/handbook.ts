import { version } from '../package.json'
import { readFileSync } from 'node:fs'
import { marked } from 'marked'
import type { Plugin } from 'vite'

export function handbook(): Plugin {
  function guide() {
    // Only the local, versioned README goes through this build-time renderer.
    // No user document is evaluated as HTML.
    const readme = readFileSync('README.md', 'utf8').split('## 从源码构建')[0].replaceAll('release/', '')
    const sections = readme
      .split(/^## /m)
      .slice(1)
      .map((part, index) => {
        const name = part.split('\n')[0]
        const html = marked.parse('## ' + part, { async: false, gfm: true })
        return { id: 'guide-' + index, name, html }
      })
    const body = sections.map(({ id, html }) => '<section id="' + id + '">' + html + '</section>').join('\n')
    const toc = sections.map((s) => '<a href="#' + s.id + '">' + s.name + '</a>').join('')
    const style = readFileSync('src/ui/manual.css', 'utf8')
    const page =
      '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>枝图 · 使用手册</title><style>' +
      style +
      '</style></head><body class="manual-page"><main><header><div class="manual-brand">枝图<span>' +
      version +
      '</span></div><h1>使用手册</h1></header><div class="manual-layout"><nav>' +
      toc +
      '</nav><article class="manual-content">' +
      body +
      '</article></div></main></body></html>'
    return { body, page }
  }
  return {
    name: 'zhitu-manual',
    transformIndexHtml(html) {
      return html.replace('</body>', () => '<template id="manual-source">' + guide().body + '</template></body>')
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: '使用说明.html', source: guide().page })
    },
  }
}
