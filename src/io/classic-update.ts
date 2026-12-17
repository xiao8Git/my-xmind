import { assetMime } from './assets'
import { type Assets, type Sheet, type TopicExtras, type Topic } from '../core/model'
import { appendedNotes, reviseRuns } from '../core/rich'
import { visit } from '../core/tree'
import { providers } from '../core/extensions'
import { writeClassic } from './classic'
import { decode, utf8 } from './archive'
import { equal } from './preserve'
import { elems, first, parseXml, xmlEscape, xmlHeader } from './xml'

const xml = (bytes: Uint8Array) => parseXml(decode(bytes))
const serialize = (document: Document, old?: Uint8Array) => {
  const declaration = old ? decode(old).match(/^<\?xml[^?]+\?>/)?.[0] : undefined
  const header = declaration ? declaration.replace(/encoding=["'][^"']+["']/i, 'encoding="UTF-8"') : xmlHeader
  // WebKit serializes a Document with an XML declaration, whereas other
  // engines omit it. Serialize each child once, including comments and PIs.
  const serializer = new XMLSerializer()
  const body = Array.from(document.childNodes, (n) => serializer.serializeToString(n)).join('')
  const result = utf8(header + body)
  xml(result)
  return result
}

function items(sheets: Sheet[]) {
  const all = new Map<string, { style?: { properties: unknown }; title?: string; notes?: Topic['notes'] }>()
  for (const sheet of sheets) {
    all.set(sheet.id, sheet)
    sheet.relationships?.forEach((r) => all.set(r.id, r))
    visit(sheet.rootTopic, ({ node }) => {
      all.set(node.id, node)
      node.boundaries?.forEach((b) => all.set(b.id, b))
      node.summaries?.forEach((s) => all.set(s.id, s))
    })
  }
  return all
}

// Fast path for plain title edits. Keep the actual XML bytes surrounding
// each changed text node: namespaces, extension payloads, indentation, PIs,
// raw width units and the style references shared by different topics.
function renameOnly(raw: Uint8Array, previous: Sheet[], next: Sheet[]) {
  const replacement = new Map<string, string>()
  const after = items(next)
  const serialized = JSON.stringify(previous, function (key, value) {
    if (key === 'title' && typeof this.id === 'string' && after.has(this.id)) {
      const title = after.get(this.id)?.title
      if (title != null && title !== value) {
        replacement.set(this.id, title)
        return title
      }
    }
    return value
  })
  if (!replacement.size || !equal(JSON.parse(serialized), next)) return
  const text = decode(raw)
  if (raw[0] === 255 || raw[0] === 254) return
  const doc = xml(raw)
  const titles = [...doc.getElementsByTagNameNS('*', 'title')]
  const spans: Array<{ start: number; end: number; body: string }> = []
  const tags = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<\/?(?:[^>"']|"[^"]*"|'[^']*')*>/g
  let titleIndex = 0,
    start = -1
  for (const m of text.matchAll(tags)) {
    const tag = m[0]
    if (/^<(?:[\w.-]+:)?title(?=[\s/>])/.test(tag)) {
      if (start !== -1) return
      if (/\/>$/.test(tag)) {
        titleIndex++
        continue
      }
      start = m.index! + tag.length
    } else if (/^<\/(?:[\w.-]+:)?title\s*>$/.test(tag)) {
      const title = titles[titleIndex++]
      if (start < 0 || !title) return
      const id = title.parentElement?.getAttribute('id')
      if (id && replacement.has(id)) {
        if (title.children.length || title.childNodes.length > 1) return
        const value = replacement.get(id)!
        const old = text.slice(start, m.index)
        const body =
          old.startsWith('<![CDATA[') && old.endsWith(']]>') && !value.includes(']]>')
            ? '<![CDATA[' + value + ']]>'
            : xmlEscape(value)
        spans.push({ start, end: m.index!, body })
      }
      start = -1
    }
  }
  if (spans.length !== replacement.size || titles.length !== titleIndex) return
  let last = 0,
    updated = ''
  for (const span of spans) {
    updated += text.slice(last, span.start) + span.body
    last = span.end
  }
  const result = utf8(
    (raw[0] === 239 && raw[1] === 187 && raw[2] === 191 ? '\uFEFF' : '') + updated + text.slice(last),
  )
  xml(result)
  return result
}

const entities = new Set(['topic', 'sheet', 'boundary', 'summary', 'relationship', 'comment'])
const textTags = new Set([
  'title',
  'label',
  'plain',
  'assigned-to',
  'start-date',
  'end-date',
  'right-number',
  'prefix',
  'suffix',
])
const indexed: Record<string, string> = {
  topics: 'type',
  extension: 'provider',
  'control-point': 'index',
  'marker-ref': 'marker-id',
}
function token(child: Element, index: number) {
  const tag = child.localName
  if (tag === 'extension' && providers.includes(child.getAttribute('provider') ?? '')) return 'extension|task'
  const prop = entities.has(tag) ? 'id' : indexed[tag]
  return tag + '|' + (prop ? (child.getAttribute(prop) ?? '') : tag === 'label' ? index : '')
}
function children(el?: Element) {
  const result = new Map<string, Element>()
  let label = 0
  for (const child of el?.children ?? []) {
    result.set(token(child, child.localName === 'label' ? label++ : 0), child)
  }
  return result
}
function syncText(el: Element, value: string) {
  const walker = el.ownerDocument.createTreeWalker(el, 12)
  const nodes: Node[] = []
  while (walker.nextNode()) nodes.push(walker.currentNode)
  if (!nodes.length) {
    el.append(value)
    return
  }
  // Preserve text anchors on rich titles, comments and CDATA sections.
  const revised = reviseRuns(
    nodes.map((n, i) => ({ text: n.nodeValue ?? '', index: i })),
    value,
  )
  const pieces = nodes.map(() => '')
  for (const run of revised) pieces[Number(run.index ?? 0)] += run.text
  for (const [i, n] of nodes.entries()) {
    const text = pieces[i]
    if (n.nodeType === 4 && text.includes(']]>'))
      n.parentNode?.replaceChild(el.ownerDocument.createTextNode(text), n)
    else n.nodeValue = text
  }
}
function appendClassicNote(target: Element, next: Element, text: string) {
  const doc = target.ownerDocument
  const node = first(next, 'plain')
  const plain = first(target, 'plain')
  if (node) {
    if (plain) syncText(plain, node.textContent ?? '')
    else target.insertBefore(doc.importNode(node, true), target.firstChild)
  }
  const html = first(target, 'html')
  if (!html) return
  const previous = first(html, 'p')
  for (const line of ['', ...text.split(/\r\n?|\n/)]) {
    const p = doc.createElementNS(
      previous?.namespaceURI ?? 'http://www.w3.org/1999/xhtml',
      previous?.nodeName ?? 'xhtml:p',
    )
    p.textContent = line
    html.append(p)
  }
}
function taskUpdate(target: Element, prior: Element, next: Element) {
  const content = first(target, 'content')
  const a = first(prior, 'content'),
    b = first(next, 'content')
  if (!content || !a || !b) return false
  const box = first(content, 'task-info') ?? first(content, 'taskInfo') ?? content
  const read = (el: Element, key: string) => el.getAttribute(key) ?? first(el, key)?.textContent ?? undefined
  const groups = [
    ['start-date', 'startDate', 'start'],
    ['end-date', 'endDate', 'due', 'dueDate', 'due-date'],
    ['assigned-to', 'assignee', 'owner'],
    ['progress'],
    ['check-point'],
    ['priority'],
  ]
  for (const keys of groups) {
    const field = keys[0]
    const old = read(a, field),
      value = read(b, field)
    if (old === value) continue
    const nodes = keys.filter((k) => box.hasAttribute(k) || first(box, k))
    if (!nodes.length) nodes.push(field)
    for (const key of nodes) {
      const child = first(box, key)
      const was = read(box, key)
      if (value == null) {
        box.removeAttribute(key)
        child?.remove()
        continue
      }
      let updated = value
      if (was && field.endsWith('-date') && /^\d{4}-\d{1,2}-\d{1,2}/.test(was)) {
        updated = was.replace(/^\d{4}-\d{1,2}-\d{1,2}/, value.slice(0, 10))
      }
      if (field === 'progress' && was && (parseFloat(was) > 1 || was.endsWith('%'))) {
        const percent = Math.round(Number(value) * 100)
        updated = percent === 1 && !was.endsWith('%') ? '0.01' : String(percent) + (was.endsWith('%') ? '%' : '')
      }
      if (box.hasAttribute(key) || (!child && b.hasAttribute(field))) box.setAttribute(key, updated)
      if (child) syncText(child, updated)
      else if (!box.hasAttribute(key)) {
        const el = target.ownerDocument.createElementNS(box.namespaceURI, key)
        el.textContent = updated
        box.appendChild(el)
      }
      if (field === 'progress' && read(box, 'status') != null) {
        const status = Number(value) >= 1 ? 'done' : read(box, 'status') === 'done' ? 'todo' : read(box, 'status')!
        if (box.hasAttribute('status')) box.setAttribute('status', status)
        else syncText(first(box, 'status')!, status)
      }
    }
  }
  return true
}
function attrTo(el: Element, attribute: Attr) {
  if (attribute.namespaceURI) el.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
  else el.setAttribute(attribute.name, attribute.value)
}
function pair(previous: Element, raw: Element) {
  const links = new Map<Element, Element>()
  const lookup = new Map<string, Element>()
  const bind = (a: Element, b: Element) => {
    links.set(a, b)
    const id = a.getAttribute('id')
    if (id && entities.has(a.localName)) lookup.set(id, a)
    const mapped = children(b)
    const order = new Map<string, number>()
    for (const [key, element] of children(a)) {
      const n = element.localName
      const i = order.get(n) ?? 0
      order.set(n, i + 1)
      let original = mapped.get(key)
      if (!original && entities.has(n)) {
        const item = elems(b, n)[i]
        if (item && !item.hasAttribute('id')) original = item
      }
      if (!original && n === 'topics' && element.getAttribute('type') === 'attached')
        original = mapped.get('topics|')
      if (original) bind(element, original)
    }
  }
  bind(previous, raw)
  return { links, lookup }
}
function projectDocument(
  source: Document,
  before: Document,
  after: Document,
  keepStyle: Set<string>,
  keepNotes = new Set<string>(),
  extraNotes = new Map<string, string>(),
) {
  const { links, lookup } = pair(before.documentElement, source.documentElement)
  let changed = false
  const add = (current: Element) => {
    if (current.localName === 'html') return source.importNode(current, true)
    const shallow = source.importNode(current, false)
    if (!current.children.length) {
      shallow.textContent = current.textContent
      return shallow
    }
    for (const c of current.children) shallow.append(resolve(c))
    return shallow
  }
  function resolve(current: Element, previous?: Element): Element {
    const id = current.getAttribute('id')
    if (id && entities.has(current.localName)) previous = lookup.get(id) ?? previous
    const target = previous && links.get(previous)
    if (target && current.localName === 'notes') {
      const tid = current.parentElement?.getAttribute('id') ?? ''
      if (keepNotes.has(tid)) return target
      const added = extraNotes.get(tid)
      if (added) {
        appendClassicNote(target, current, added)
        changed = true
        return target
      }
    }
    if (target && current.localName === 'html') {
      const replacement = source.importNode(current, true)
      target.replaceWith(replacement)
      changed = true
      return replacement
    }
    if (!previous || !target) {
      changed = true
      return add(current)
    }
    merge(target, previous, current)
    return target
  }
  function merge(target: Element, prior: Element, next: Element) {
    if (next.localName === 'extension' && providers.includes(next.getAttribute('provider') ?? '')) {
      if (prior.isEqualNode(next)) return
      if (taskUpdate(target, prior, next)) {
        changed = true
        return
      }
    }
    const id = prior.getAttribute('id')
    const keep = (name: string) => name === 'id' || (name === 'style-id' && id && keepStyle.has(id))
    for (const attr of prior.attributes) {
      if (keep(attr.name) || next.hasAttribute(attr.name)) continue
      target.removeAttributeNS(attr.namespaceURI, attr.localName)
      if (attr.namespaceURI) target.removeAttribute(attr.localName)
      changed = true
    }
    for (const attr of next.attributes) {
      if (keep(attr.name) || prior.getAttribute(attr.name) === attr.value) continue
      if (
        attr.namespaceURI &&
        target.hasAttribute(attr.localName) &&
        !target.hasAttributeNS(attr.namespaceURI, attr.localName)
      )
        target.setAttribute(attr.localName, attr.value)
      else attrTo(target, attr)
      changed = true
    }
    if (
      textTags.has(next.localName) ||
      (next.localName === 'content' && next.parentElement?.localName === 'comment')
    ) {
      if (prior.textContent !== next.textContent) {
        syncText(target, next.textContent ?? '')
        changed = true
      }
      return
    }
    const a = children(prior),
      b = children(next)
    // Changes in node order are applied to each typed sibling list. Opaque
    // XML children and their namespace declarations never go through a model.
    const lists = new Set<string>(),
      reordered = new Set<string>()
    for (const node of [...a.values(), ...b.values()]) if (entities.has(node.localName)) lists.add(node.localName)
    for (const kind of lists) {
      const prevList = elems(prior, kind),
        list = elems(next, kind)
      if (
        equal(
          prevList.map((n) => n.getAttribute('id')),
          list.map((n) => n.getAttribute('id')),
        )
      )
        continue
      reordered.add(kind)
      const existing = prevList
        .map((n) => links.get(n))
        .filter((v): v is Element => !!v && v.parentElement === target)
      const cursor = source.createComment('insert')
      target.insertBefore(cursor, existing[0] ?? null)
      for (const child of existing) child.remove()
      for (const child of list) target.insertBefore(resolve(child), cursor)
      cursor.remove()
      changed = true
    }
    for (const [key, n] of a) {
      if (b.has(key) || lists.has(n.localName)) continue
      const item = links.get(n)
      if (item?.parentElement !== target) continue
      if (n.localName === 'extensions' || n.localName === 'children') {
        const keep = new Set(children(n).keys())
        children(item).forEach((c, k) => {
          if (keep.has(k)) c.remove()
        })
        if (!item.children.length) item.remove()
      } else item.remove()
      changed = true
    }
    for (const [key, n] of b) {
      const was = a.get(key)
      if (reordered.has(n.localName)) continue
      if (was && !links.has(was) && was.isEqualNode(n)) continue
      const dest = resolve(n, was)
      if (dest.parentElement !== target) {
        target.appendChild(dest)
        changed = true
      }
      if (n.localName === 'plain' && !first(next, 'html') && was?.textContent !== n.textContent) {
        const html = first(target, 'html')
        if (html) syncText(html, n.textContent ?? '')
      }
    }
    if (next.localName === 'marker-refs' && !equal([...a.keys()], [...b.keys()])) {
      const mapped = children(target)
      for (const key of b.keys()) {
        const el = mapped.get(key)
        if (el) target.append(el)
      }
      changed = true
    }
  }
  merge(source.documentElement, before.documentElement, after.documentElement)
  return changed
}
function manifest(old: Assets, files: Assets, fresh: Assets) {
  const path = 'META-INF/manifest.xml'
  const previous = old[path]
  const doc = xml(previous ?? fresh[path])
  const root = doc.documentElement
  const names = new Set<string>()
  let changed = !previous
  for (const el of elems(root, 'file-entry')) {
    const name = el.getAttribute('full-path')
    if (!name) continue
    names.add(name)
    if (Object.hasOwn(old, name) && !Object.hasOwn(files, name)) {
      el.remove()
      changed = true
    }
  }
  for (const name of Object.keys(files)) {
    if (name === path || names.has(name) || (previous && Object.hasOwn(old, name))) continue
    const entry = doc.createElementNS(root.namespaceURI, 'file-entry')
    entry.setAttribute('full-path', name)
    entry.setAttribute('media-type', assetMime(name))
    root.appendChild(entry)
    changed = true
  }
  if (changed) files[path] = serialize(doc, previous)
}
export function patchClassic(
  previous: Sheet[],
  next: Sheet[],
  base: Sheet[],
  result: Sheet[],
  topics: Record<string, TopicExtras>,
  old: Assets,
  files: Assets,
) {
  const input = old['content.xml']
  const quick = renameOnly(input, previous, next)
  if (quick) files['content.xml'] = quick
  const prior: Assets = {},
    updated: Assets = {}
  const originalExtras: Record<string, TopicExtras> = Object.create(null)
  for (const s of previous)
    visit(s.rootTopic, ({ node }) => {
      if (node.zt) originalExtras[node.id] = node.zt
    })
  const themeKeys = new Map<string, string>()
  for (const sheet of base)
    if (typeof sheet.theme?.id === 'string') themeKeys.set(JSON.stringify(sheet.theme), sheet.theme.id)
  const existingThemes = new Set(themeKeys.values())
  writeClassic(base, prior, originalExtras, themeKeys)
  writeClassic(result, updated, topics, themeKeys)
  if (!quick) {
    const current = xml(input),
      before = xml(prior['content.xml']),
      after = xml(updated['content.xml'])
    const keepStyle = new Set<string>(),
      keepNotes = new Set<string>(),
      extraNotes = new Map<string, string>()
    const previousItems = items(base)
    const currentItems = items(result)
    for (const [id, n] of currentItems) {
      if (previousItems.has(id) && equal(previousItems.get(id)?.style?.properties, n.style?.properties))
        keepStyle.add(id)
      const old = previousItems.get(id)?.notes
      if (previousItems.has(id) && equal(old, n.notes)) keepNotes.add(id)
      else if (old && n.notes) {
        const prefix = (old.plain?.content?.replace(/\n$/, '') ?? '') + '\n\n'
        const plain = n.notes.plain?.content?.replace(/\n$/, '')
        if (plain?.startsWith(prefix)) {
          const addition = plain.slice(prefix.length)
          if (addition && equal(appendedNotes(old, addition), n.notes)) extraNotes.set(id, addition)
        }
      }
    }
    const required = new Set<string>(),
      themes = new Set<string>()
    const beforeThemes = new Map(
      elems(before.documentElement, 'sheet').map((sheet) => [
        sheet.getAttribute('id'),
        sheet.getAttribute('theme'),
      ]),
    )
    for (const node of after.getElementsByTagName('*')) {
      const id = node.getAttribute('id'),
        ref = node.getAttribute('style-id')
      if (id && ref && !keepStyle.has(id)) required.add(ref)
      if (!id && ref && node.localName === 'span') {
        let ancestor = node.parentElement
        while (ancestor && ancestor.localName !== 'topic') ancestor = ancestor.parentElement
        const tid = ancestor?.getAttribute('id') ?? ''
        if (!keepNotes.has(tid) && !extraNotes.has(tid)) required.add(ref)
      }
      const theme = node.getAttribute('theme')
      if (theme && node.localName === 'sheet' && beforeThemes.get(id) !== theme && !existingThemes.has(theme))
        themes.add(theme)
    }
    if (required.size || themes.size) {
      const fresh = xml(updated['styles.xml'])
      const target = xml(old['styles.xml'] ?? updated['styles.xml'])
      const root = target.documentElement
      if (!old['styles.xml']) root.replaceChildren()
      const listFor = (tag: string) => {
        const known = first(root, tag)
        if (known) return known
        const list = target.createElementNS(root.namespaceURI, tag)
        root.append(list)
        return list
      }
      if (themes.size) {
        const automatic = new Set<string>()
        const definitions = elems(first(fresh.documentElement, 'master-styles'), 'style').filter((s) =>
          themes.has(s.getAttribute('id') ?? ''),
        )
        for (const def of definitions)
          for (const ref of def.getElementsByTagNameNS('*', 'default-style'))
            automatic.add(ref.getAttribute('style-id') ?? '')
        for (const style of elems(first(fresh.documentElement, 'automatic-styles'), 'style')) {
          if (automatic.has(style.getAttribute('id') ?? ''))
            listFor('automatic-styles').append(target.importNode(style, true))
        }
        for (const def of definitions) listFor('master-styles').append(target.importNode(def, true))
      }
      if (required.size) {
        const list = listFor('styles')
        for (const el of elems(first(fresh.documentElement, 'styles'), 'style')) {
          if (required.has(el.getAttribute('id') ?? '')) list.append(target.importNode(el, true))
        }
      }
      files['styles.xml'] = serialize(target, old['styles.xml'])
    }
    if (projectDocument(current, before, after, keepStyle, keepNotes, extraNotes))
      files['content.xml'] = serialize(current, input)
    const key = 'comments.xml'
    if (old[key] || updated[key]) {
      const empty = () => parseXml('<comments xmlns="urn:xmind:xmap:xmlns:comments:2.0" version="2.0"/>')
      const comments = old[key] ? xml(old[key]) : empty()
      if (
        projectDocument(
          comments,
          prior[key] ? xml(prior[key]) : empty(),
          updated[key] ? xml(updated[key]) : empty(),
          new Set(),
        )
      ) {
        files[key] = serialize(comments, old[key])
      }
    }
  }
  if (old['META-INF/manifest.xml'] || Object.keys(files).some((k) => !Object.hasOwn(old, k)))
    manifest(old, files, updated)
}
