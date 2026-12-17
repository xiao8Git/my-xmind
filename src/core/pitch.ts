import { type Topic, type Sheet, groups, noteOf } from './model'
import { children } from './tree'
import { designOf } from './design'

export interface SlideData {
  topic: Topic
  path: string[]
  bullets: Topic[]
  tint: string
  part: number
  notes: string
}
export function slidesFor(sheet: Sheet): SlideData[] {
  const slides: SlideData[] = []
  const theme = designOf(sheet).colors
  function walk(node: Topic, path: string[], tint: string) {
    const entries = groups.flatMap((g) => node.children?.[g] ?? [])
    for (let start = 0; start < Math.max(1, entries.length); start += 6) {
      const bullets = entries.slice(start, start + 6)
      const notes = [noteOf(node), ...bullets.map((b) => (noteOf(b) ? b.title + '\n' + noteOf(b) : ''))]
        .filter(Boolean)
        .join('\n\n')
      slides.push({ topic: node, path, tint, bullets, part: Math.floor(start / 6) + 1, notes })
    }
    entries.forEach((c, i) => {
      if (
        children(c).length ||
        c.image ||
        c.children?.callout?.length ||
        c.children?.summary?.length ||
        c.children?.detached?.length
      ) {
        walk(c, [...path, node.title], path.length ? tint : theme.colors[i % theme.colors.length])
      }
    })
  }
  walk(sheet.rootTopic, [], theme.root)
  return slides
}
export function brief(t: Topic) {
  const note = noteOf(t).split('\n')[0]
  if (note) return note
  if (t.zt?.task)
    return [t.zt.task.owner, t.zt.task.due, t.zt.task.progress != null ? t.zt.task.progress + '%' : '']
      .filter(Boolean)
      .join(' · ')
  return (
    children(t)
      .slice(0, 3)
      .map((n) => n.title)
      .join(' · ') ||
    t.labels?.join(' · ') ||
    ''
  )
}
