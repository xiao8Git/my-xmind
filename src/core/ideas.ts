import { id, newTopic, type Sheet, setStyle, type Point, type Topic } from './model'
import { groupOf, moveTopics, visit } from './tree'

export const paper = ['#FFF0B9', '#DDF2FA', '#E9E2FF', '#D9F4DC', '#FFE0E6', '#FBE5CD']
export function collectIdeas(input: string, author: string, tint = 0) {
  const ideas = input
    .split(/\r?\n/)
    .map((s) => s.replace(/^\s*(?:[-*•]|\d+[.、)])\s+/, '').trim())
    .filter(Boolean)
  if (ideas.length > 120 || ideas.some((v) => v.length > 800))
    throw new Error('每次最多 120 条想法，每条最多 800 字。')
  return ideas.map((title, i) => {
    const bg = paper[(i + tint) % paper.length]
    const node = newTopic(title, { zt: { idea: { author } }, customWidth: 192 })
    setStyle(node, {
      'svg:fill': bg,
      'fo:color': '#293651',
      'fo:font-size': '15pt',
      'fo:font-weight': 'normal',
      'shape-class': 'org.xmind.topicShape.roundedRect',
      'border-line-width': '0pt',
    })
    return node
  })
}
export function inbox(sheet: Sheet) {
  return (sheet.rootTopic.children?.detached ?? []).filter((n) => n.zt?.idea)
}
export function pinIdeas(sheet: Sheet, nodes: Topic[], startX: number, startY: number) {
  const current = inbox(sheet)
  const occupied = current.map((v) => v.position).filter((v) => !!v)
  const x = occupied[0]?.x ?? startX
  let y = occupied[0]?.y ?? startY
  let j = 0,
    height = 0
  const estimated = (text: string) => 100 + Math.ceil(text.length / 11) * 22
  if (current.length && current.some((v) => v.title.length > 22)) {
    y = current.reduce((max, t) => Math.max(max, (t.position?.y ?? 0) + estimated(t.title) / 2 + 60), startY)
  }
  for (const t of nodes) {
    let point: Point
    const h = estimated(t.title)
    do {
      if (j && j % 3 === 0) {
        y += Math.max(height, 125)
        height = 0
      }
      point = { x: x + (j % 3) * 315, y: y + h / 2 }
      j++
    } while (occupied.some((p) => Math.abs(p.x - point.x) < 295 && Math.abs(p.y - point.y) < h / 2 + 60))
    height = Math.max(height, h)
    t.position = point
  }
  groupOf(sheet.rootTopic, 'detached').push(...nodes)
}
export function gatherIdeas(sheet: Sheet, ids: string[], dest: string, heading?: string) {
  const inputs = inbox(sheet).filter((n) => ids.includes(n.id))
  if (!inputs.length || inputs.some((n) => n.id === dest)) return false
  let target = dest
  if (heading?.trim()) {
    let parent: Topic | undefined
    visit(sheet.rootTopic, ({ node }) => {
      if (node.id === dest) parent = node
    })
    if (!parent) return false
    target = id()
    groupOf(parent, 'attached').push(newTopic(heading.trim(), { id: target }))
    delete parent.branch
  }
  if (
    !moveTopics(
      sheet,
      inputs.map((n) => n.id),
      target,
      'child',
    )
  )
    return false
  for (const node of inputs) {
    if (node.zt?.idea) delete node.zt.idea
    delete node.customWidth
    delete node.style
  }
  return true
}
