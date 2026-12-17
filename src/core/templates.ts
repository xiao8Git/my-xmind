import { newDoc, newSheet, newTopic, setNote, setMarker, type Structure, type Topic } from './model'
import { insert } from './tree'
import { iso, localDay } from './tasks'

interface Template {
  name: string
  structure: Structure
  theme: string
  branches: [string, string, string[]][]
}
export const templates: Template[] = [
  { name: '空白导图', structure: 'mind', theme: 'aurora', branches: [] },
  {
    name: '新品发布计划',
    structure: 'mind',
    theme: 'aurora',
    branches: [
      ['产品定位', 'target', ['目标用户画像', '核心价值主张', '竞品分析']],
      ['营销推广', 'megaphone', ['社交媒体预热', '内容营销', '渠道合作']],
      ['发布执行', 'rocket', ['发布会流程', '产品上线', '客户支持']],
      ['效果复盘', 'chart', ['数据追踪', '收集用户反馈', '优化迭代']],
      ['物料准备', 'palette', ['视觉设计', '产品介绍页', '宣传视频']],
      ['项目规划', 'calendar', ['时间节点', '团队分工', '预算分配']],
    ],
  },
  {
    name: '读书笔记',
    structure: 'right',
    theme: 'forest',
    branches: [
      ['基本信息', 'book', ['作者与背景', '写作动机']],
      ['核心观点', 'bulb', ['关键概念', '论据与案例', '值得摘录的句子']],
      ['阅读思考', 'message', ['新的理解', '尚待解答的问题']],
      ['实践应用', 'target', ['可以试试的做法', '回顾时间']],
    ],
  },
  {
    name: '项目里程碑',
    structure: 'timeline',
    theme: 'lilac',
    branches: [
      ['立项', 'flag', ['确认范围', '确定目标']],
      ['调研', 'search', ['用户访谈', '梳理需求']],
      ['开发', 'code', ['原型评审', '功能实现']],
      ['验收', 'check', ['测试回归', '上线确认']],
      ['交付', 'rocket', ['培训支持', '复盘总结']],
    ],
  },
  {
    name: '团队架构',
    structure: 'down',
    theme: 'ocean',
    branches: [
      ['产品组', 'box', ['产品经理', '用户研究']],
      ['设计组', 'palette', ['交互设计', '视觉设计']],
      ['研发组', 'code', ['客户端', '服务端', '质量保障']],
      ['运营组', 'people', ['内容运营', '客户成功']],
    ],
  },
  {
    name: '问题分析',
    structure: 'fish',
    theme: 'dusk',
    branches: [
      ['人员', 'people', ['经验', '协作']],
      ['工具', 'settings', ['性能', '易用性']],
      ['材料', 'box', ['数量', '质量']],
      ['流程', 'list', ['审批', '标准']],
      ['环境', 'globe', ['场地', '外部条件']],
      ['衡量', 'chart', ['指标', '反馈']],
    ],
  },
  {
    name: '旅行计划',
    structure: 'mind',
    theme: 'berry',
    branches: [
      ['出行准备', 'check', ['证件', '行李清单', '出行保险']],
      ['交通', 'plane', ['往返车票', '市内交通']],
      ['住宿', 'home', ['预订酒店', '确认入住时间']],
      ['行程安排', 'calendar', ['第一天', '第二天', '第三天']],
      ['美食', 'coffee', ['特色小吃', '餐厅预订']],
      ['旅行预算', 'wallet', ['固定花费', '每日预算']],
    ],
  },
  {
    name: '会议记录',
    structure: 'brace',
    theme: 'ink',
    branches: [
      ['会议信息', 'calendar', ['日期和地点', '参会人员']],
      ['议题讨论', 'message', ['进展同步', '困难和风险']],
      ['决策', 'bulb', ['方案选择', '决策依据']],
      ['行动项', 'check', ['责任人', '截止时间', '下次会议']],
    ],
  },
  {
    name: 'SWOT 分析',
    structure: 'grid',
    theme: 'aurora',
    branches: [
      ['优势 S', 'rocket', ['独特能力', '已有资源']],
      ['劣势 W', 'search', ['能力短板', '资源缺口']],
      ['机会 O', 'bulb', ['市场趋势', '潜在合作']],
      ['威胁 T', 'flag', ['竞争对手', '外部风险']],
    ],
  },
  {
    name: '学习清单',
    structure: 'tree',
    theme: 'forest',
    branches: [
      ['打好基础', 'book', ['明确学习目标', '制定复习节奏']],
      ['专项训练', 'target', ['完成练习', '纠正错题']],
      ['总结输出', 'list', ['整理知识点', '讲给别人听']],
    ],
  },
]
export function fromTemplate(index = 0, structure?: Structure) {
  const spec = templates[index] ?? templates[0]
  const sheet = newSheet(
    index === 1 ? '发布计划' : '画布 1',
    index ? spec.name : '中心主题',
    structure ?? spec.structure,
  )
  sheet.zt = { theme: spec.theme }
  const root = sheet.rootTopic
  const nodes: Topic[] = spec.branches.map(([name, icon, items]) =>
    newTopic(name, { zt: { icon }, children: { attached: items.map((t) => newTopic(t)) } }),
  )
  if (nodes.length) insert(root, nodes)
  if (index === 1) {
    const leaf = (branch: number, child: number) => nodes[branch].children!.attached![child]
    setNote(leaf(0, 0), '整理访谈记录，重点关注使用场景、购买动机和现有方案的不足。')
    setMarker(leaf(1, 0), 'priority', 'priority-1')
    setMarker(leaf(4, 0), 'task', 'task-done')
    setNote(leaf(5, 1), '明确每一项工作的负责人和交付时间。')
    setMarker(leaf(2, 1), 'flag', 'flag-red')
    const today = localDay()
    for (const [a, b, owner, start, due, progress] of [
      [0, 2, '产品组', -8, -5, 100],
      [4, 0, '设计组', -6, -2, 100],
      [4, 1, '设计组', -3, 2, 60],
      [1, 0, '市场组', -1, 4, 35],
      [2, 0, '运营组', 3, 6, 0],
      [2, 1, '研发组', 6, 6, 0],
      [3, 1, '产品组', 7, 10, 0],
    ] as const) {
      leaf(a, b).zt = { task: { owner, start: iso(today + start), due: iso(today + due), progress } }
    }
    leaf(4, 1).zt!.task!.dependsOn = [leaf(4, 0).id]
    leaf(2, 1).zt!.task!.dependsOn = [leaf(2, 0).id, leaf(4, 1).id]
    leaf(2, 1).zt!.task!.milestone = true
    leaf(3, 1).zt!.task!.dependsOn = [leaf(2, 1).id]
  }
  if (index === 9) nodes.forEach((n) => n.children!.attached!.forEach((t) => setMarker(t, 'task', 'task-start')))
  return newDoc(index ? spec.name : '未命名导图', sheet)
}
