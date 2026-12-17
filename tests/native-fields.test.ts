import { it, expect, describe } from 'vitest'
import { readXmind, writeXmind } from '../src/io/xmind'
import { decode, pack, unpack, utf8 } from '../src/io/archive'
import { newDoc, newTopic, taskProgress, type Topic } from '../src/core/model'
import { assignExtension, extension, NUMBER, TASK, numberFor } from '../src/core/extensions'
import { children, insert } from '../src/core/tree'
import { Editor } from '../src/core/editor'

describe('Native fields independent of the application sidecar', () => {
  it('preserves task dates and fractional progress through content.json alone', () => {
    const e = new Editor(newDoc())
    e.add('child', undefined, '整理问题')
    e.setTask({ owner: '测试', progress: 45, start: '2026-12-27', due: '2027-01-04' })
    e.marker('priority-2')
    e.update(
      (n) => {
        n.zt = { numbering: true }
      },
      [e.sheet.rootTopic.id],
    )
    const files = unpack(writeXmind(e.get().doc))
    delete files['zhitu.json']
    const json = JSON.parse(decode(files['content.json']))
    const item = json[0].rootTopic.children.attached[0]
    const fields = extension(item, TASK)!.content
    expect(fields.progress).toBe(0.45)
    expect(fields.start).toBe(new Date('2026-12-27T00:00:00').getTime())
    expect(fields.due).toBe(new Date('2027-01-04T23:59:59.999').getTime())
    expect(fields.priority).toBe(2)
    expect(extension(item, NUMBER)?.content.pattern).toBe('numeral-arabic')
    const re = readXmind(pack(files), '副本.xmind').sheets[0].rootTopic
    expect(children(re)[0].zt?.task).toEqual(e.node.zt!.task)
    expect(numberFor(children(re)[0], re, 0)).toBe('1. ')
  })
  it('merges edited dates and preserves foreign task members', () => {
    const doc = newDoc()
    const original = {
      progress: 0.28,
      startDate: '2026-11-21',
      dueDate: '2027-02-05',
      assignees: [{ id: 'f', name: '于云' }],
      dependencies: [{ id: 'a' }],
      unrelated: { key: true },
    }
    assignExtension(doc.sheets[0].rootTopic, TASK, original)
    const raw = pack({ 'content.json': utf8(JSON.stringify(doc.sheets)) })
    const e = new Editor(readXmind(raw, '项目.xmind'))
    expect(e.node.zt?.task?.owner).toBe('于云')
    expect(taskProgress(e.node)).toBe(28)
    e.setTask({ due: '2027-03-05', progress: 60 })
    const after = readXmind(writeXmind(e.get().doc), '项目.xmind')
    const ext = extension(after.sheets[0].rootTopic, TASK)!.content
    expect(ext).toMatchObject({ ...original, progress: 0.6, dueDate: '2027-03-05' })
    e.setTask(null)
    expect(extension(e.node, TASK)).toBeUndefined()
  })
  it('reads and emits namespace-qualified XMind 8 image sources', () => {
    const doc = newDoc()
    const img: Topic = newTopic('图像', { image: { src: 'xap:attachments/one.png', width: 50, height: 30 } })
    insert(doc.sheets[0].rootTopic, [img])
    const files = unpack(writeXmind(doc, { classic: true }))
    const xml = decode(files['content.xml'])
    expect(xml).toContain('xhtml:src="xap:attachments/one.png"')
    for (const key of ['src', 'xhtml:src']) {
      files['content.xml'] = utf8(xml.replace('xhtml:src=', key + '='))
      const t = readXmind(pack(files), '旧版.xmind').sheets[0].rootTopic
      expect(children(t)[0].image).toEqual(img.image)
    }
  })
})

it('binds standalone classic comments to their topic and preserves them through modern and XML saves', () => {
  const xml =
    '<xmap-content><sheet><title>项目范围</title><topic id="hello"><title>开会</title><extensions><extension provider="org.xmind.ui.taskInfo"><content progress="35" start-date="2026-09-10"><assignee>组长</assignee></content></extension></extensions></topic></sheet></xmap-content>'
  const messages =
    '<comments xmlns="urn:xmind:xmap:xmlns:comments:2.0" version="2.0"><comment author="小云" object-id="hello" time="1543655624230"><content>审核 &amp; 签字</content></comment></comments>'
  const doc = readXmind(pack({ 'content.xml': utf8(xml), 'comments.xml': utf8(messages) }), '评论.xmind')
  const topic = doc.sheets[0].rootTopic
  expect(topic.zt?.task).toMatchObject({ start: '2026-09-10', progress: 35, owner: '组长' })
  expect(topic.comments).toMatchObject([{ author: '小云', content: '审核 & 签字', time: 1543655624230 }])
  for (const classic of [false, true]) {
    const file = writeXmind(doc, { classic })
    expect(readXmind(file, '讨论.xmind').sheets[0].rootTopic.comments).toEqual(topic.comments)
  }
})

it('converts legacy assigned-to, checkpoint, end date and progress markers without a sidecar', () => {
  const xml =
    '<xmap-content><sheet><topic><title>交付</title><marker-refs><marker-ref marker-id="task-half"/></marker-refs><extensions><extension provider="org.xmind.ui.taskInfo"><content check-point="true"><start-date>2027-2-7 08:00:00</start-date><end-date>2027-2-7 18:00:00</end-date><assigned-to>East &amp; West</assigned-to></content></extension></extensions></topic></sheet></xmap-content>'
  const doc = readXmind(pack({ 'content.xml': utf8(xml) }), '旧项目.xmind')
  const expected = { owner: 'East & West', start: '2027-02-07', due: '2027-02-07', progress: 50 }
  expect(doc.sheets[0].rootTopic.zt?.task).toMatchObject({ ...expected, milestone: true })
  for (const classic of [true, false]) {
    const content = unpack(writeXmind(doc, { classic }))
    delete content['zhitu.json']
    if (classic) {
      expect(decode(content['content.xml'])).toContain('<assigned-to>East &amp; West</assigned-to>')
      expect(decode(content['content.xml'])).toBe(xml)
    }
    const again = readXmind(pack(content), '归档.xmind')
    expect(again.sheets[0].rootTopic.zt?.task).toMatchObject(expected)
    if (classic) expect(again.sheets[0].rootTopic.zt?.task?.milestone).toBe(true)
  }
  doc.sheets[0].rootTopic.zt!.task!.due = '2027-02-08'
  const changed = unpack(writeXmind(doc))
  delete changed['zhitu.json']
  const revised = decode(changed['content.xml'])
  expect(revised).toContain('check-point="true"')
  expect(revised).toContain('<end-date>2027-02-08 18:00:00</end-date>')
  expect(revised).toContain('<start-date>2027-2-7 08:00:00</start-date>')
  expect(readXmind(pack(changed), '新版排期.xmind').sheets[0].rootTopic.zt?.task).toMatchObject({
    ...expected,
    due: '2027-02-08',
    milestone: true,
  })
})

it('修改旧版不同任务提供方保留原始嵌套方式、时间、进度单位和其他字段', () => {
  const xml =
    '<xmap-content><sheet id="s"><topic id="t"><title>日程</title><extensions><extension provider="org.xmind.ui.task"><content><task-info start-date="2025-12-15 14:10:25" dueDate="2025-12-16" progress="35" priority="3" vendor="yes"><assignee>陈</assignee><private>42</private></task-info></content></extension><extension provider="mine"><content>额外</content></extension></extensions></topic></sheet></xmap-content>'
  const doc = readXmind(pack({ 'content.xml': utf8(xml) }), '有任务.xmind')
  const editor = new Editor(doc)
  editor.setTask({ owner: '吴', start: '2026-01-01', due: '2026-01-02', progress: 87 })
  editor.marker('priority-2')
  const files = unpack(writeXmind(editor.get().doc))
  delete files['zhitu.json']
  const output = decode(files['content.xml'])
  expect(output).not.toContain('org.xmind.ui.taskInfo')
  for (const part of [
    'start-date="2026-01-01 14:10:25"',
    'dueDate="2026-01-02"',
    '<assignee>吴</assignee>',
    'progress="87"',
    'priority="2"',
    'vendor="yes"',
    '<private>42</private>',
  ])
    expect(output).toContain(part)
  expect(readXmind(pack(files), '更改.xmind').sheets[0].rootTopic.zt?.task).toMatchObject({
    owner: '吴',
    start: '2026-01-01',
    due: '2026-01-02',
    progress: 87,
  })
  editor.setTask(null)
  const without = unpack(writeXmind(editor.get().doc))
  expect(decode(without['content.xml'])).not.toContain('org.xmind.ui.task')
  expect(decode(without['content.xml'])).toContain('额外')
})

describe('保留导入的时间与数值表达', () => {
  const stamp = (day: string) => new Date(day + 'T13:24:31.500').getTime()
  it.each([
    ['毫秒时间', stamp('2028-02-28'), stamp('2028-03-01')],
    ['秒时间', Math.floor(stamp('2028-02-28') / 1000), Math.floor(stamp('2028-03-01') / 1000)],
    ['数字字符串', String(stamp('2028-02-28')), String(stamp('2028-03-01'))],
    ['时区尾缀', '2028-02-28T17:44:37.005+09:00', '2028-03-01T17:44:37.005+09:00'],
    ['普通日期', '2028-02-28', '2028-03-01'],
  ])('任务改期保持原表示 · %s', (_, old, newValue) => {
    const doc = newDoc()
    const props = { startDate: old, endDate: old, isMilestone: true, project: { id: 'work' }, progress: '30%' }
    assignExtension(doc.sheets[0].rootTopic, TASK, props)
    const e = new Editor(readXmind(pack({ 'content.json': utf8(JSON.stringify(doc.sheets)) }), '导入.xmind'))
    expect(e.node.zt?.task?.milestone).toBe(true)
    expect(taskProgress(e.node)).toBe(30)
    e.setTask({ due: '2028-03-01', progress: 1 })
    const files = unpack(writeXmind(e.get().doc))
    delete files['zhitu.json']
    const raw = JSON.parse(decode(files['content.json']))[0].rootTopic
    expect(extension(raw, TASK)?.content).toEqual({
      ...props,
      startDate: newValue,
      endDate: newValue,
      progress: '1%',
    })
    const re = readXmind(pack(files), '再读.xmind').sheets[0].rootTopic
    expect(re.zt?.task).toMatchObject({ start: '2028-03-01', due: '2028-03-01', progress: 1, milestone: true })
  })
  it.each([
    [70, 85],
    [0.7, 0.85],
    ['70', '85'],
    ['70%', '85%'],
  ])('修改进度时沿用原格式 %s', (old, desired) => {
    const doc = newDoc()
    assignExtension(doc.sheets[0].rootTopic, TASK, { progress: old })
    const e = new Editor(readXmind(pack({ 'content.json': utf8(JSON.stringify(doc.sheets)) }), '导入.xmind'))
    expect(taskProgress(e.node)).toBe(70)
    e.setTask({ progress: 85 })
    const file = readXmind(writeXmind(e.get().doc), '保存.xmind')
    expect(extension(file.sheets[0].rootTopic, TASK)?.content.progress).toBe(desired)
  })
  it('旧版百分数字符串的百分之一不会变成已完成', () => {
    for (const initial of ['15', '20%']) {
      const xml =
        '<xmap-content><sheet id="s"><topic id="t"><title>日程</title><extensions><extension provider="org.xmind.ui.taskInfo"><content progress="' +
        initial +
        '"/></extension></extensions></topic></sheet></xmap-content>'
      const e = new Editor(readXmind(pack({ 'content.xml': utf8(xml) }), '输入.xmind'))
      e.setTask({ progress: 1 })
      const files = unpack(writeXmind(e.get().doc))
      delete files['zhitu.json']
      expect(taskProgress(readXmind(pack(files), '修改.xmind').sheets[0].rootTopic)).toBe(1)
    }
  })
})

describe('任务人员和优先级与 Xmind 的互操作', () => {
  it('独立优先级字段只生成一个图标，编辑器重新打开时按原位置恢复，后续可更改和撤销', () => {
    const editor = new Editor(newDoc())
    editor.marker('flag-blue')
    editor.marker('priority-3')
    editor.setTask({ progress: 36, owner: '小安' })
    editor.marker('star-red')
    const before = editor.node.markers
    const bytes = writeXmind(editor.get().doc)
    const raw = JSON.parse(decode(unpack(bytes)['content.json']))[0].rootTopic
    expect(extension(raw, TASK)?.content.priority).toBe(3)
    expect(raw.markers.some((m: { markerId: string }) => m.markerId.startsWith('priority-'))).toBe(false)
    const next = new Editor(readXmind(bytes, '单图标.xmind'))
    expect(next.node.markers).toEqual(before)
    next.marker('priority-1')
    const again = readXmind(writeXmind(next.get().doc), '下一次.xmind')
    expect(again.sheets[0].rootTopic.markers).toEqual(next.node.markers)
    next.history()
    expect(writeXmind(next.get().doc)).toEqual(bytes)
  })
  it('修改多人任务的主负责人时，保留后续成员并避免沿用前一人的帐号', () => {
    const original = newDoc()
    const other = { name: '小李', id: 'id-100', avatar: 'icon' }
    assignExtension(original.sheets[0].rootTopic, TASK, {
      progress: 0.4,
      assignees: [{ id: 'abc-1', name: '小林' }, other],
      nested: { vendor: true },
    })
    const editor = new Editor(
      readXmind(pack({ 'content.json': utf8(JSON.stringify(original.sheets)) }), '多人.xmind'),
    )
    editor.setTask({ owner: '小红' })
    const bytes = writeXmind(editor.get().doc)
    const raw = JSON.parse(decode(unpack(bytes)['content.json']))[0].rootTopic
    expect(extension(raw, TASK)?.content).toEqual({
      progress: 0.4,
      assignees: [{ name: '小红' }, other],
      nested: { vendor: true },
    })
    expect(readXmind(bytes, '多人.xmind').sheets[0].rootTopic.zt?.task?.owner).toBe('小红')
  })
})
