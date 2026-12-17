// Synthetic task records in an independently generated workbook. Keep the
// second sheet, native theme, and different extension encodings for tests.
import { readFile, writeFile } from 'node:fs/promises'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
const files = unzipSync(await readFile('tests/fixtures/official.xmind'))
const sheets = JSON.parse(strFromU8(files['content.json']))
const main = sheets[0]
main.title = '活动进度'
delete main.relationships
const topics = [
  ['设计海报', '小王', 35, '2027-04-01', '2027-04-03'],
  ['预订教室', '小林', 50, '2027-04-04', '2027-04-06'],
  ['发布报名表', '小周', 0, '2027-04-08', '2027-04-09'],
  ['征集书目', '小夏', 100, '2027-03-26', '2027-03-27'],
].map(([title, owner, progress, a, b], i) => ({
  id: '0760000000000000000000000' + i,
  class: 'topic',
  title,
  customWidth: 179,
  notes: { plain: { content: '仅本机保留的筹备备注' } },
  markers: [
    { markerId: 'priority-' + (i + 1) },
    { markerId: ['task-3oct', 'task-half', 'task-start', 'task-done'][i] },
  ],
  extensions: [
    {
      provider: 'org.xmind.ui.task',
      content: {
        startDate: a + 'T08:30:00+08:00',
        dueDate: b + 'T16:45:10+08:00',
        assignee: owner,
        progress,
        custom: { untouched: true },
      },
    },
    { provider: 'example.private', content: { value: i } },
  ],
}))
main.rootTopic = {
  class: 'topic',
  id: main.rootTopic.id,
  title: '读书会筹备',
  structureClass: 'org.xmind.ui.logic.right',
  children: { attached: topics },
}
files['content.json'] = strToU8(JSON.stringify(sheets, null, 2))
await writeFile('tests/fixtures/ai-tasks.xmind', zipSync(files, { mtime: new Date(2026, 0, 1) }))
