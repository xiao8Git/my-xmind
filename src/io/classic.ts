import { version } from '../../package.json'
import { assetMime } from './assets'
import {
  assignExtension,
  providers,
  taskFromContent,
  UNBALANCED,
  rightNumber,
  NUMBER,
  extension,
} from '../core/extensions'
import {
  type Comment,
  comments,
  commentTime,
  type Annotation,
  type Assets,
  type Sheet,
  type Style,
  type Topic,
  type TopicExtras,
  groups,
  id,
  newTopic,
  setMarker,
  taskProgress,
} from '../core/model'
import { ClassicThemes, readStyles, legacyNote, noteXml, dimension } from './classic-styles'
import { decode, utf8 } from './archive'
import { attrs, body, elems, first, parseXml, xmlEscape as esc, xmlHeader } from './xml'

const number = (s?: string | null) => {
  const value = parseFloat(s ?? '')
  return Number.isFinite(value) ? value : undefined
}
function point(el: Element) {
  return { x: number(dimension(el, 'x')) ?? 0, y: number(dimension(el, 'y')) ?? 0 }
}
export function readClassic(files: Assets, generate = id): Sheet[] {
  const identifier = (el: Element) => el.getAttribute('id') || generate()
  if (files['META-INF/manifest.xml'] && /encryption-data/.test(decode(files['META-INF/manifest.xml']))) {
    throw new Error('旧版文件已加密，请从 Xmind 另存一份未加密的副本。')
  }
  const doc = parseXml(decode(files['content.xml']))
  const { styles, themes } = readStyles(files['styles.xml'], generate)
  const commentMap = new Map<string, Comment[]>()
  if (files['comments.xml']) {
    const messageFile = parseXml(decode(files['comments.xml']))
    for (const el of elems(messageFile.documentElement, 'comment')) {
      const key = el.getAttribute('object-id')
      if (!key) continue
      const list = commentMap.get(key) ?? []
      const time = number(el.getAttribute('time'))
      list.push({
        id: identifier(el),
        author: el.getAttribute('author') || '匿名',
        content: body(el, 'content'),
        ...(time ? { time } : {}),
        ...(el.getAttribute('resolved') === 'true' ? { resolved: true } : {}),
      })
      commentMap.set(key, list)
    }
  }
  const styleOf = (el: Element) => {
    const s = styles.get(el.getAttribute('style-id') ?? '')
    return s ? { ...s, properties: { ...s.properties } } : undefined
  }
  function readTopic(el: Element, depth: number): Topic {
    if (depth > 256) throw new Error('导图层级过深。')
    const topic = newTopic(body(el, 'title'), { id: identifier(el) })
    if (commentMap.has(topic.id)) topic.comments = commentMap.get(topic.id)
    let job: Record<string, string | number> | undefined
    for (const ext of elems(first(el, 'extensions'), 'extension')) {
      const name = ext.getAttribute('provider') ?? ''
      const content = first(ext, 'content')
      if (content && name === UNBALANCED) {
        assignExtension(topic, UNBALANCED, { 'right-number': body(content, 'right-number') || '-1' })
      }
      if (content && name === NUMBER) {
        const pattern = content.getAttribute('pattern') ?? body(content, 'pattern')
        const fixed = number(content.getAttribute('fixed-index') ?? body(content, 'fixed-index'))
        const tiered = content.getAttribute('tiered') ?? first(content, 'tiered')?.textContent
        if (pattern)
          assignExtension(topic, NUMBER, {
            pattern,
            ...(fixed != null ? { fixedIndex: fixed } : {}),
            ...(tiered != null ? { tiered: tiered === 'true' } : {}),
          })
      }
      if (!content || !providers.includes(name)) continue
      const source = first(content, 'task-info') ?? first(content, 'taskInfo') ?? content
      const fields: Record<string, string | number> = {}
      for (const key of [
        'owner',
        'assignee',
        'assigned-to',
        'start',
        'startDate',
        'start-date',
        'due',
        'dueDate',
        'due-date',
        'end-date',
        'endDate',
        'priority',
        'progress',
        'status',
        'check-point',
      ]) {
        const value = source.getAttribute(key) ?? body(source, key)
        if (!value) continue
        const k = key === 'assigned-to' ? 'assignee' : key.replace('-date', 'Date')
        if (k === 'progress' && value.endsWith('%')) fields[k] = value
        else if (k === 'priority' || k === 'progress') fields[k] = number(value) ?? value
        else if (k.endsWith('Date'))
          fields[k] = value
            .trim()
            .replace(
              /^(\d{4})-(\d{1,2})-(\d{1,2})\b/,
              (_, y: string, m: string, d: string) => y + '-' + m.padStart(2, '0') + '-' + d.padStart(2, '0'),
            )
        else fields[k] = value
      }
      if (Object.keys(fields).length) job = fields
    }
    const numbering = first(el, 'numbering')
    if (numbering) {
      topic.numbering = {}
      for (const [name, key] of [
        ['number-format', 'numberFormat'],
        ['prepending-numbers', 'prependingNumbers'],
        ['prefix', 'prefix'],
        ['suffix', 'suffix'],
        ['separator', 'separator'],
      ] as const) {
        const value = numbering.getAttribute(name) ?? first(numbering, name)?.textContent
        if (value != null) topic.numbering[key] = value
      }
    }
    const structure = el.getAttribute('structure-class')
    if (structure) topic.structureClass = structure
    if (el.getAttribute('branch') === 'folded') topic.branch = 'folded'
    const w = number(dimension(first(el, 'title'), 'width'))
    if (w) topic.customWidth = w
    const style = styleOf(el)
    if (style) topic.style = style
    const link =
      el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ??
      el.getAttribute('xlink:href') ??
      el.getAttribute('href')
    if (link) topic.href = link
    const pos = first(el, 'position')
    if (pos) topic.position = point(pos)
    const img = first(el, 'img')
    const src =
      img?.getAttributeNS('http://www.w3.org/1999/xhtml', 'src') ??
      img?.getAttribute('xhtml:src') ??
      img?.getAttribute('src')
    const align = img?.getAttributeNS('http://www.w3.org/1999/xhtml', 'align') ?? img?.getAttribute('align')
    if (img && src)
      topic.image = {
        ...(align ? { align } : {}),
        src,
        width: number(dimension(img, 'width')),
        height: number(dimension(img, 'height')),
      }
    const notes = first(el, 'notes')
    if (notes) topic.notes = legacyNote(notes, styles)
    const labels = elems(first(el, 'labels'), 'label').map((v) => v.textContent || '')
    if (labels.length) topic.labels = labels
    const markers = elems(first(el, 'marker-refs'), 'marker-ref')
      .map((m) => ({ markerId: m.getAttribute('marker-id') || '' }))
      .filter((m) => m.markerId)
    if (markers.length) topic.markers = markers
    if (job) {
      const task = taskFromContent(job)
      if (!('progress' in job) && !job.status) task.progress = taskProgress(topic) ?? 0
      if (job['check-point'] === 'true') task.milestone = true
      ;(topic.zt ??= {}).task = task
      if (
        typeof job.priority === 'number' &&
        job.priority >= 1 &&
        job.priority <= 7 &&
        !markers.some((m) => m.markerId.startsWith('priority-'))
      )
        setMarker(topic, 'priority', 'priority-' + job.priority)
    }
    for (const g of elems(first(el, 'children'), 'topics')) {
      const kind = groups.find((k) => k === g.getAttribute('type')) ?? 'attached'
      const list = ((topic.children ??= {})[kind] ??= [])
      list.push(...elems(g, 'topic').map((node) => readTopic(node, depth + 1)))
    }
    const annotations = (tag: 'boundary' | 'summary'): Annotation[] =>
      elems(first(el, tag === 'boundary' ? 'boundaries' : 'summaries'), tag).map((a) => ({
        id: identifier(a),
        class: tag,
        range: a.getAttribute('range') ?? '(0,-1)',
        title: body(a, 'title') || undefined,
        topicId: a.getAttribute('topic-id') || undefined,
        style: styleOf(a),
      }))
    const boundaries = annotations('boundary'),
      summaries = annotations('summary')
    if (boundaries.length) topic.boundaries = boundaries
    if (summaries.length) topic.summaries = summaries
    return topic
  }
  return elems(doc.documentElement, 'sheet').map((el, i) => {
    const root = first(el, 'topic')
    if (!root) throw new Error('旧版工作表中缺少中心主题。')
    const sheet: Sheet = {
      id: identifier(el),
      class: 'sheet',
      title: body(el, 'title') || '画布 ' + (i + 1),
      rootTopic: readTopic(root, 0),
      style: styleOf(el),
    }
    const theme = themes.get(el.getAttribute('theme') ?? el.getAttribute('theme-id') ?? '')
    if (theme) sheet.theme = theme
    const positioning = el.getAttribute('topic-positioning')
    if (positioning === 'free' || positioning === 'fixed') sheet.topicPositioning = positioning
    const rels = elems(first(el, 'relationships'), 'relationship')
    if (rels.length)
      sheet.relationships = rels.map((r) => ({
        id: identifier(r),
        class: 'relationship',
        title: body(r, 'title'),
        end1Id: r.getAttribute('end1') ?? '',
        end2Id: r.getAttribute('end2') ?? '',
        style: styleOf(r),
        controlPoints: Object.fromEntries(
          elems(first(r, 'control-points'), 'control-point').map((p) => [
            p.getAttribute('index') ?? '0',
            p.hasAttribute('angle') && p.hasAttribute('amount')
              ? { angle: number(p.getAttribute('angle')) ?? 0, amount: number(p.getAttribute('amount')) ?? 0 }
              : point(p),
          ]),
        ),
      }))
    return sheet
  })
}

const ns =
  ' xmlns:fo="http://www.w3.org/1999/XSL/Format" xmlns:svg="http://www.w3.org/2000/svg" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:xlink="http://www.w3.org/1999/xlink"'
const title = (s?: string) => '<title>' + esc(s) + '</title>'
export function writeClassic(
  sheets: Sheet[],
  files: Assets,
  extra: Record<string, TopicExtras> = {},
  themeKeys = new Map<string, string>(),
) {
  const themes = new ClassicThemes(themeKeys)
  const messages: string[] = []
  const styles: string[] = []
  const addStyle = (s: Style | undefined, type: string) => {
    if (!s?.properties) return
    const key = id()
    styles.push(
      '<style id="' + key + '" type="' + type + '"><' + type + '-properties' + attrs(s.properties) + '/></style>',
    )
    return key
  }
  function writeTopic(t: Topic): string {
    for (const c of comments(t))
      messages.push(
        '<comment' +
          attrs({
            id: c.id,
            'object-id': t.id,
            author: c.author,
            time: commentTime(c),
            resolved: c.resolved ? 'true' : undefined,
          }) +
          '><content>' +
          esc(c.content) +
          '</content></comment>',
      )
    let xml =
      '<topic' +
      attrs({
        id: t.id,
        'structure-class': t.structureClass,
        'style-id': addStyle(t.style, 'topic'),
        'xlink:href': t.href,
        branch: t.branch,
      }) +
      '>'
    xml += '<title' + attrs({ 'svg:width': t.customWidth }) + '>' + esc(t.title) + '</title>'
    if (t.numbering) {
      const { numberFormat, prefix, suffix, prependingNumbers, separator } = t.numbering
      xml +=
        '<numbering' +
        attrs({ 'number-format': numberFormat, 'prepending-numbers': prependingNumbers, separator }) +
        '>' +
        (prefix == null ? '' : '<prefix>' + esc(prefix) + '</prefix>') +
        (suffix == null ? '' : '<suffix>' + esc(suffix) + '</suffix>') +
        '</numbering>'
    }
    if (t.position) xml += '<position' + attrs({ 'svg:x': t.position.x, 'svg:y': t.position.y }) + '/>'
    if (t.image)
      xml +=
        '<xhtml:img' +
        attrs({
          'xhtml:src': t.image.src,
          'svg:width': t.image.width,
          'svg:height': t.image.height,
          'xhtml:align': t.image.align,
        }) +
        '/>'
    if (t.labels?.length)
      xml += '<labels>' + t.labels.map((s) => '<label>' + esc(s) + '</label>').join('') + '</labels>'
    if (t.notes) xml += noteXml(t, addStyle)
    if (t.markers?.length)
      xml +=
        '<marker-refs>' +
        t.markers.map((m) => '<marker-ref marker-id="' + esc(m.markerId) + '"/>').join('') +
        '</marker-refs>'
    const sets = groups
      .map((g) => {
        const list = t.children?.[g]
        return list?.length ? '<topics type="' + g + '">' + list.map(writeTopic).join('') + '</topics>' : ''
      })
      .join('')
    const boundaries = t.boundaries
      ?.map(
        (b) =>
          '<boundary' +
          attrs({ id: b.id, range: b.range, 'style-id': addStyle(b.style, 'boundary') }) +
          '>' +
          title(b.title) +
          '</boundary>',
      )
      .join('')
    const summaries = t.summaries
      ?.map(
        (s) =>
          '<summary' +
          attrs({ id: s.id, range: s.range, 'style-id': addStyle(s.style, 'summary'), 'topic-id': s.topicId }) +
          '/>',
      )
      .join('')
    const split = rightNumber(t)
    const extensions: string[] = []
    const itemNumber = extension(t, NUMBER)?.content
    if (itemNumber?.pattern)
      extensions.push(
        '<extension provider="' +
          NUMBER +
          '"><content' +
          attrs({ pattern: itemNumber.pattern, 'fixed-index': itemNumber.fixedIndex, tiered: itemNumber.tiered }) +
          '/></extension>',
      )
    if (split != null)
      extensions.push(
        '<extension provider="' +
          UNBALANCED +
          '"><content><right-number>' +
          split +
          '</right-number></content></extension>',
      )
    const task = extra[t.id]?.task
    if (task) {
      const parts = [
        task.start ? '<start-date>' + esc(task.start) + ' 00:00:00</start-date>' : '',
        task.due ? '<end-date>' + esc(task.due) + ' 23:59:59</end-date>' : '',
        task.owner ? '<assigned-to>' + esc(task.owner) + '</assigned-to>' : '',
      ]
      const fields = attrs({
        'check-point': task.milestone ? 'true' : undefined,
        priority: t.markers?.find((m) => /^priority-[1-7]$/.test(m.markerId))?.markerId.slice(9),
        progress: typeof task.progress === 'number' ? task.progress / 100 : undefined,
      })
      extensions.push(
        '<extension provider="org.xmind.ui.taskInfo"><content' +
          fields +
          '>' +
          parts.join('') +
          '</content></extension>',
      )
    }
    if (extensions.length) xml += '<extensions>' + extensions.join('') + '</extensions>'
    if (sets) xml += '<children>' + sets + '</children>'
    if (boundaries) xml += '<boundaries>' + boundaries + '</boundaries>'
    if (summaries) xml += '<summaries>' + summaries + '</summaries>'
    return xml + '</topic>'
  }
  const content = sheets
    .map((s) => {
      const rels = s.relationships
        ?.map((r) => {
          const cp = Object.entries(r.controlPoints ?? {})
            .map(
              ([i, p]) =>
                '<control-point' +
                attrs({
                  index: i,
                  ...('angle' in p ? { angle: p.angle, amount: p.amount } : { 'svg:x': p.x, 'svg:y': p.y }),
                }) +
                '/>',
            )
            .join('')
          return (
            '<relationship' +
            attrs({ id: r.id, end1: r.end1Id, end2: r.end2Id, 'style-id': addStyle(r.style, 'relationship') }) +
            '>' +
            title(r.title) +
            (cp ? '<control-points>' + cp + '</control-points>' : '') +
            '</relationship>'
          )
        })
        .join('')
      return (
        '<sheet' +
        attrs({
          id: s.id,
          'style-id': addStyle(s.style, 'map'),
          theme: themes.add(s),
          'topic-positioning': s.topicPositioning,
        }) +
        '>' +
        writeTopic(s.rootTopic) +
        title(s.title) +
        (rels ? '<relationships>' + rels + '</relationships>' : '') +
        '</sheet>'
      )
    })
    .join('')
  files['content.xml'] = utf8(
    xmlHeader +
      '<xmap-content xmlns="urn:xmind:xmap:xmlns:content:2.0" version="2.0"' +
      ns +
      '>' +
      content +
      '</xmap-content>',
  )
  if (messages.length)
    files['comments.xml'] = utf8(
      xmlHeader +
        '<comments version="2.0" xmlns="urn:xmind:xmap:xmlns:comments:2.0">' +
        messages.join('') +
        '</comments>',
    )
  files['styles.xml'] = utf8(
    xmlHeader +
      '<xmap-styles xmlns="urn:xmind:xmap:xmlns:style:2.0" version="2.0"' +
      ns +
      '>' +
      themes.toString() +
      '<styles>' +
      styles.join('') +
      '</styles></xmap-styles>',
  )
  files['meta.xml'] = utf8(
    xmlHeader +
      '<meta xmlns="urn:xmind:xmap:xmlns:meta:2.0" version="2.0"><Creator><Name>枝图</Name><Version>' +
      version +
      '</Version></Creator></meta>',
  )
  const entries = Object.keys(files).map(
    (path) =>
      '<file-entry' +
      attrs({
        'full-path': path,
        'media-type': assetMime(path),
      }) +
      '/>',
  )
  files['META-INF/manifest.xml'] = utf8(
    xmlHeader + '<manifest xmlns="urn:xmind:xmap:xmlns:manifest:1.0">' + entries.join('') + '</manifest>',
  )
}
