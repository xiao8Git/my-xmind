import {
  type Annotation,
  type Assets,
  type ChildGroup,
  type Relationship,
  type Sheet,
  type Topic,
  groups,
  id,
  newTopic,
  copy,
} from './model'

export interface Entry {
  node: Topic
  parent?: Topic
  group: ChildGroup | 'root'
  index: number
  depth: number
}
export function visit(root: Topic, fn: (entry: Entry) => void, visibleOnly = false) {
  function walk(node: Topic, depth: number, index: number, group: Entry['group'], parent?: Topic) {
    fn({ node, parent, group, index, depth })
    if (!node.children) return
    for (const kind of groups) {
      if (visibleOnly && node.branch === 'folded' && (kind === 'attached' || kind === 'summary')) continue
      node.children[kind]?.forEach((c, i) => walk(c, depth + 1, i, kind, node))
    }
  }
  walk(root, 0, 0, 'root')
}
export function indexTree(root: Topic, visibleOnly = false) {
  const index = new Map<string, Entry>()
  visit(root, (entry) => index.set(entry.node.id, entry), visibleOnly)
  return index
}
export const children = (node: Topic) => node.children?.attached ?? []
export const groupOf = (node: Topic, group: ChildGroup) => ((node.children ??= {})[group] ??= [])
export function pathTo(index: Map<string, Entry>, tid: string) {
  const path: Topic[] = []
  let current = index.get(tid)
  while (current) {
    path.unshift(current.node)
    current = current.parent && index.get(current.parent.id)
  }
  return path
}
export function topSelected(index: Map<string, Entry>, ids: string[]) {
  const selected = new Set(ids)
  return [...index.values()].filter((e) => {
    if (!selected.has(e.node.id)) return false
    let p = e.parent
    while (p) {
      if (selected.has(p.id)) return false
      p = index.get(p.id)?.parent
    }
    return true
  })
}
export function rangeOf(range: string | undefined, length: number): [number, number] {
  const parts = range?.match(/-?\d+/g)?.map(Number)
  if (!parts || parts.length < 2) return [0, length - 1]
  return [Math.max(0, parts[0]), Math.min(length - 1, parts[1] < 0 ? length - 1 : parts[1])]
}
export const rangeString = (start: number, end: number) => '(' + start + ',' + end + ')'

// Xmind stores group membership as inclusive sibling indices. Recompute them
// from the actual children on inserts, deletes and moves, before dropping links.
function editChildren(parent: Topic, edit: (nodes: Topic[]) => void, replacements = new Map<string, string>()) {
  const nodes = groupOf(parent, 'attached')
  const old = nodes.map((n) => n.id)
  edit(nodes)
  if (!parent.summaries?.length && !parent.boundaries?.length) return
  const positions = new Map(nodes.map((n, i) => [n.id, i]))
  for (const key of ['summaries', 'boundaries'] as const) {
    if (!parent[key]) continue
    parent[key] = parent[key].filter((item) => {
      if (item.range === 'master') return true
      const [start, end] = rangeOf(item.range, old.length)
      const members = old
        .slice(start, end + 1)
        .map((k) => positions.get(replacements.get(k) ?? k))
        .filter((p): p is number => p !== undefined)
      if (members.length) {
        item.range = rangeString(Math.min(...members), Math.max(...members))
        return true
      }
      if (item.topicId && parent.children?.summary) {
        parent.children.summary = parent.children.summary.filter((n) => n.id !== item.topicId)
      }
      return false
    })
  }
}
export function insert(parent: Topic, nodes: Topic[], position = children(parent).length) {
  editChildren(parent, (list) => list.splice(position, 0, ...nodes))
  delete parent.branch
}
export function addSibling(root: Topic, tid: string, value: Topic, before = false) {
  const e = indexTree(root).get(tid)
  if (e?.parent && e.group === 'attached') {
    insert(e.parent, [value], e.index + (before ? 0 : 1))
    if (e.node.zt?.side) value.zt = { ...value.zt, side: e.node.zt.side }
  } else if (e?.group === 'detached' && e.parent) {
    const p = e.node.position ?? { x: 0, y: 0 }
    value.position = { x: p.x, y: p.y + (before ? -72 : 72) }
    groupOf(e.parent, 'detached').splice(e.index + 1, 0, value)
  } else insert(e?.node ?? root, [value])
}
export function wrapTopics(sheet: Sheet, tids: string[], wrapper: Topic) {
  const entries = topSelected(indexTree(sheet.rootTopic), tids)
  const parent = entries[0]?.parent
  if (!parent || entries.some((e) => e.group !== 'attached' || e.parent !== parent)) return false
  const ids = new Set(entries.map((e) => e.node.id))
  wrapper.children = { attached: entries.map((e) => e.node) }
  editChildren(
    parent,
    (list) => {
      list.splice(0, list.length, ...list.filter((n) => !ids.has(n.id)))
      list.splice(entries[0].index, 0, wrapper)
    },
    new Map(entries.map((e) => [e.node.id, wrapper.id])),
  )
  return true
}
function removeEntry(entry: Entry) {
  const { parent, group, node } = entry
  if (!parent || group === 'root') return
  const remove = (list: Topic[]) => {
    const index = list.findIndex((c) => c.id === node.id)
    if (index >= 0) list.splice(index, 1)
  }
  if (group === 'attached') editChildren(parent, remove)
  else {
    remove(groupOf(parent, group))
    if (group === 'summary') parent.summaries = parent.summaries?.filter((s) => s.topicId !== node.id)
  }
  if (!children(parent).length) delete parent.branch
}
export function pruneDependencies(t: Topic, keep: (key: string) => boolean) {
  const task = t.zt?.task
  if (!task?.dependsOn?.length || task.dependsOn.every(keep)) return
  task.dependsOn = task.dependsOn.filter(keep)
  if (!task.dependsOn.length) delete task.dependsOn
}
export function pruneLinks(sheet: Sheet) {
  const pending: Topic[] = []
  const all = new Set<string>()
  visit(sheet.rootTopic, ({ node }) => {
    all.add(node.id)
    if (node.zt?.task?.dependsOn?.length) pending.push(node)
    node.boundaries?.forEach((b) => all.add(b.id))
    node.summaries?.forEach((s) => all.add(s.id))
  })
  if (sheet.relationships?.length)
    sheet.relationships = sheet.relationships.filter((r) => all.has(r.end1Id) && all.has(r.end2Id))
  for (const t of pending) pruneDependencies(t, (k) => all.has(k))
}
export function removeTopics(sheet: Sheet, ids: string[], keepChildren = false) {
  const index = indexTree(sheet.rootTopic)
  const entries = topSelected(
    index,
    ids.filter((i) => i !== sheet.rootTopic.id),
  )
  const next = entries[0]?.parent?.id ?? sheet.rootTopic.id
  for (const entry of entries) {
    if (keepChildren && entry.parent && entry.group === 'attached' && children(entry.node).length) {
      const kids = children(entry.node)
      editChildren(
        entry.parent,
        (list) => {
          const pos = list.findIndex((n) => n.id === entry.node.id)
          if (pos >= 0) list.splice(pos, 1, ...kids)
        },
        new Map([[entry.node.id, kids[0].id]]),
      )
    } else removeEntry(entry)
  }
  pruneLinks(sheet)
  return next
}
export function floatTopics(sheet: Sheet, places: Map<string, { x: number; y: number }>) {
  const ix = indexTree(sheet.rootTopic)
  const entries = topSelected(ix, [...places.keys()]).filter(
    (e) => e.group === 'attached' || e.group === 'detached',
  )
  if (!entries.length) return false
  for (const e of entries) {
    if (e.group !== 'detached' || e.parent !== sheet.rootTopic) {
      removeEntry(e)
      groupOf(sheet.rootTopic, 'detached').push(e.node)
    }
    if (e.node.zt) delete e.node.zt.side
    const p = places.get(e.node.id)!
    e.node.position = { x: Math.round(p.x), y: Math.round(p.y) }
  }
  pruneLinks(sheet)
  return true
}
export function moveTopics(sheet: Sheet, ids: string[], destId: string, how: 'child' | 'before' | 'after') {
  const index = indexTree(sheet.rootTopic)
  const dest = index.get(destId)
  const from = topSelected(index, ids)
  if (!dest || !from.length || from.some((e) => !e.parent || e.group === 'summary' || e.group === 'callout'))
    return false
  const path = new Set(pathTo(index, destId).map((n) => n.id))
  if (from.some((e) => path.has(e.node.id))) return false
  const intoChild = how === 'child' || dest.group !== 'attached' || !dest.parent
  const parent = intoChild ? dest.node : dest.parent!
  const nodes = from.map((e) => e.node)
  const moving = new Set(nodes.map((n) => n.id))
  for (const e of from) {
    if (e.group !== 'attached' || e.parent !== parent) removeEntry(e)
    delete e.node.position
    if (e.node.zt) delete e.node.zt.side
  }
  // Dropping the last member of a group onto its own summary would remove
  // the destination. Callers discard this draft on failure.
  if (!indexTree(sheet.rootTopic).has(parent.id)) return false
  editChildren(parent, (list) => {
    const rest = list.filter((n) => !moving.has(n.id))
    const pos = intoChild ? rest.length : rest.findIndex((n) => n.id === destId) + (how === 'after' ? 1 : 0)
    rest.splice(pos, 0, ...nodes)
    list.splice(0, list.length, ...rest)
  })
  delete parent.branch
  pruneLinks(sheet)
  return true
}
export function reorder(sheet: Sheet, tid: string, action: 'up' | 'down' | 'indent' | 'outdent') {
  const lookup = indexTree(sheet.rootTopic)
  const entry = lookup.get(tid)
  if (!entry?.parent || entry.group !== 'attached') return false
  const parent = entry.parent
  if (action === 'outdent')
    return lookup.get(parent.id)?.group === 'attached' && moveTopics(sheet, [tid], parent.id, 'after')
  const sibling = children(parent)[entry.index + (action === 'down' ? 1 : -1)]
  return (
    !!sibling &&
    moveTopics(sheet, [tid], sibling.id, action === 'indent' ? 'child' : action === 'up' ? 'before' : 'after')
  )
}
export function addGroup(sheet: Sheet, ids: string[], kind: Annotation['class'], title: string) {
  const targets = topSelected(indexTree(sheet.rootTopic), ids)
  const parent = targets[0]?.parent
  if (!parent || targets.some((t) => t.group !== 'attached' || t.parent !== parent)) return
  const range = rangeString(targets[0].index, targets[targets.length - 1].index)
  const item: Annotation = { id: id(), class: kind, range }
  if (kind === 'summary') {
    const summary = newTopic(title)
    item.topicId = summary.id
    groupOf(parent, 'summary').push(summary)
    ;(parent.summaries ??= []).push(item)
  } else {
    item.title = title
    ;(parent.boundaries ??= []).push(item)
  }
  return item
}
export function findDecoration(sheet: Sheet, key: string) {
  const rel = sheet.relationships?.find((r) => r.id === key)
  if (rel) return { item: rel, parent: undefined }
  for (const { node } of indexTree(sheet.rootTopic).values()) {
    const item = node.boundaries?.find((b) => b.id === key) ?? node.summaries?.find((s) => s.id === key)
    if (item) return { item, parent: node }
  }
}
export function removeDecoration(sheet: Sheet, key: string) {
  const found = findDecoration(sheet, key)
  if (!found) return
  const { parent, item } = found
  if (item.class === 'relationship') sheet.relationships = sheet.relationships?.filter((r) => r.id !== key)
  else if (item.class === 'boundary' && parent) parent.boundaries = parent.boundaries?.filter((b) => b.id !== key)
  else if (item.topicId) removeTopics(sheet, [item.topicId])
  pruneLinks(sheet)
}

export interface Fragment {
  nodes: Topic[]
  links: Relationship[]
  assets?: Assets
}
export function fragment(sheet: Sheet, ids: string[]): Fragment {
  const nodes = topSelected(indexTree(sheet.rootTopic), ids).map((e) => e.node)
  const all = new Set<string>()
  nodes.forEach((n) => visit(n, ({ node }) => all.add(node.id)))
  return copy({ nodes, links: sheet.relationships?.filter((r) => all.has(r.end1Id) && all.has(r.end2Id)) ?? [] })
}
export function remapTopicLinks(node: Topic, mapping: ReadonlyMap<string, string>, merging = false) {
  for (const s of node.summaries ?? []) if (s.topicId) s.topicId = mapping.get(s.topicId) ?? s.topicId
  if (Array.isArray(node.extensions))
    for (const ext of node.extensions) {
      const deps = ext?.content?.dependencies
      if (Array.isArray(deps))
        for (const d of deps)
          if (d && typeof d === 'object') {
            for (const key of ['id', 'topicId', 'taskId']) if (mapping.has(d[key])) d[key] = mapping.get(d[key])
          }
    }
  const task = node.zt?.task
  if (task?.dependsOn?.some((id) => mapping.has(id))) {
    const ids = task.dependsOn.map((id) => mapping.get(id) ?? id)
    task.dependsOn = merging ? [...new Set(ids)] : ids
  }
  if (node.href?.startsWith('xmind:#')) {
    const target = mapping.get(node.href.slice(7))
    if (target) node.href = 'xmind:#' + target
  }
}
// Remap IDs in two passes so cross-links to later siblings still resolve.
export function cloneFragment(source: Fragment, mapping = new Map<string, string>()): Fragment {
  const data: Fragment = copy({ nodes: source.nodes, links: source.links })
  if (source.assets) data.assets = source.assets
  const replace = (object: { id: string }) => {
    const next = id()
    mapping.set(object.id, next)
    object.id = next
  }
  data.nodes.forEach((t) =>
    visit(t, ({ node }) => {
      replace(node)
      if (node.style) node.style.id = id()
      if (Array.isArray(node.comments))
        for (const c of node.comments) if (c && typeof c.id === 'string') replace(c)
      for (const ann of [...(node.boundaries ?? []), ...(node.summaries ?? [])]) {
        replace(ann)
        if (ann.style) ann.style.id = id()
      }
    }),
  )
  data.nodes.forEach((t) =>
    visit(t, ({ node }) => {
      remapTopicLinks(node, mapping)
    }),
  )
  data.links.forEach((link) => {
    replace(link)
    if (link.style) link.style.id = id()
    link.end1Id = mapping.get(link.end1Id) ?? link.end1Id
    link.end2Id = mapping.get(link.end2Id) ?? link.end2Id
  })
  return data
}
export function cloneSheets(sheets: Sheet[]) {
  const mapping = new Map(sheets.map((s) => [s.id, id()]))
  const { nodes, links } = cloneFragment(
    { nodes: sheets.map((s) => s.rootTopic), links: sheets.flatMap((s) => s.relationships ?? []) },
    mapping,
  )
  let offset = 0
  return sheets.map((sheet, i) => {
    const cloned = copy(sheet)
    cloned.id = mapping.get(sheet.id)!
    cloned.rootTopic = nodes[i]
    if (cloned.relationships) {
      const length = cloned.relationships.length
      cloned.relationships = links.slice(offset, offset + length)
      offset += length
    }
    if (cloned.style) cloned.style.id = id()
    return cloned
  })
}
export function cloneSheet(sheet: Sheet) {
  const result = cloneSheets([sheet])[0]
  result.title += ' 副本'
  return result
}
