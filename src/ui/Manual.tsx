import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { openLink } from '../io/bridge'
import { Dialog } from './common'
import './manual.css'

export function Manual() {
  const article = useRef<HTMLElement>(null)
  const [query, search] = useState('')
  const [selected, select] = useState('')
  const pages = useMemo(() => {
    const source = document.querySelector<HTMLTemplateElement>('#manual-source')
    return [...(source?.content.querySelectorAll('section') ?? [])].map((section) => ({
      id: section.id,
      title: section.querySelector('h2')?.textContent,
      section,
      text: section.textContent.toLowerCase(),
    }))
  }, [])
  const keyword = query.toLowerCase().trim()
  const items = pages.filter((p) => p.text.includes(keyword))
  const current = items.find((p) => p.id === selected) ?? items[0]
  useLayoutEffect(() => {
    const page = article.current
    if (!page || !current) return
    const copy = current.section.cloneNode(true) as HTMLElement
    if (keyword) {
      const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT)
      const texts: Text[] = []
      while (walker.nextNode()) texts.push(walker.currentNode as Text)
      for (const node of texts) {
        const text = node.data.toLowerCase()
        let i = 0,
          hit = text.indexOf(keyword)
        if (hit < 0) continue
        const out = document.createDocumentFragment()
        while (hit >= 0) {
          const match = document.createElement('mark')
          match.textContent = node.data.slice(hit, hit + keyword.length)
          out.append(node.data.slice(i, hit), match)
          i = hit + keyword.length
          hit = text.indexOf(keyword, i)
        }
        out.append(node.data.slice(i))
        node.replaceWith(out)
      }
    }
    page.replaceChildren(copy)
    page.scrollTop = 0
    const first = page.querySelector('mark')
    if (first && first.getBoundingClientRect().top > page.getBoundingClientRect().bottom - 30) {
      page.scrollTop = first.getBoundingClientRect().top - page.getBoundingClientRect().top - 60
    }
  }, [current, keyword])
  return (
    <Dialog title="枝图使用手册" width={890}>
      <div className="manual-layout">
        <nav aria-label="手册章节">
          <input
            type="search"
            aria-label="搜索手册"
            value={query}
            onChange={(ev) => search(ev.target.value)}
            placeholder="搜索手册…"
          />
          {items.map((item) => (
            <button key={item.id} aria-current={item === current} onClick={() => select(item.id)}>
              {item.title}
            </button>
          ))}
        </nav>
        {current ? (
          <article
            className="manual-content"
            tabIndex={0}
            aria-label="章节内容"
            ref={article}
            onClick={(event) => {
              const link = (event.target as Element).closest('a')
              if (link) {
                event.preventDefault()
                openLink(link.href)
              }
            }}
          />
        ) : (
          <p role="status">未找到对应内容，请换一个关键词。</p>
        )}
      </div>
    </Dialog>
  )
}
