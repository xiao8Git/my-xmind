import { Topic, RootTopic, Relationship, Summary, Marker, Workbook } from 'xmind-generator'
import { writeFile } from 'node:fs/promises'

const map = Workbook([
  RootTopic('读书会')
    .sheetTitle('本月活动')
    .children([
      Topic('选书')
        .ref('topic:book')
        .note('与成员讨论本月阅读主题')
        .labels(['内容', '本周'])
        .markers([Marker.Priority.p1]),
      Topic('安排分享')
        .ref('topic:talk')
        .children([Topic('预订教室').markers([Marker.Task.done]), Topic('准备提纲')]),
      Topic('会后反馈').ref('topic:survey'),
    ])
    .summaries([Summary('活动筹备', { from: 'topic:book', to: 'topic:talk' })])
    .relationships([Relationship('复盘', { from: 'topic:survey', to: 'topic:book' })]),
  RootTopic('待读书单')
    .sheetTitle('下月书目')
    .children([Topic('设计'), Topic('文学')]),
])
await writeFile('tests/fixtures/official.xmind', new Uint8Array(await map.archive()))
