import { utf8 } from '../io/archive'

export const stickerColors = [
  ['#273980', '#5477ee', '#dce7ff', '#ffbb5f'],
  ['#1b514d', '#36aa98', '#d5f5e8', '#ffb456'],
  ['#74391a', '#f28740', '#ffebcd', '#60ceb9'],
  ['#582877', '#9c69e2', '#eee0ff', '#fd9ab2'],
  ['#842d4e', '#ec6999', '#ffe2e9', '#ffbf4c'],
  ['#22344e', '#58728f', '#dce5ef', '#89e0cf'],
]
// Small original drawings, all on a 128-unit grid with a shared ink, paper,
// highlight and accent palette. No topic text is interpolated into SVG.
export const stickers: [string, RegExp, string][] = [
  [
    '阅读',
    /书|读|阅读|知识|学习|阅读|book|read|study/i,
    '<path fill="P" d="M15 36Q39 31 64 42Q89 31 113 36V100Q89 96 64 108Q39 96 15 100Z"/><path fill="white" d="M22 26Q50 27 64 39Q78 27 106 26V90Q82 89 64 101Q46 89 22 90Z"/><path d="M64 39V101M33 47Q44 47 53 52M33 59Q44 59 53 64M33 71Q44 71 53 76M75 62Q84 57 95 57M75 74Q84 69 95 69"/><path fill="A" d="M81 31L94 28V52L87 46L81 53Z"/>',
  ],
  [
    '拍摄',
    /影|照片|相机|拍|camera|photo/i,
    '<path fill="P" d="M16 42Q16 35 23 35H39L46 24H82L89 35H104Q112 35 112 43V94Q112 101 105 101H23Q16 101 16 94Z"/><path fill="T" d="M16 50H112V83H16Z"/><circle fill="white" cx="64" cy="66" r="27"/><circle fill="P" cx="64" cy="66" r="17"/><circle fill="white" stroke="none" cx="58" cy="60" r="6"/><circle fill="A" cx="99" cy="44" r="5"/>',
  ],
  [
    '生长',
    /自然|春|生长|树|花|环境|农业|植物|生态|grow|eco|plant/i,
    '<path fill="P" d="M63 64Q69 25 104 23Q108 61 63 64Z"/><path fill="T" d="M61 70Q22 71 21 35Q59 36 61 70Z"/><path d="M64 84V65L86 42M64 72L40 51"/><path fill="A" d="M39 82H89L83 108H45Z"/><rect x="34" y="75" width="60" height="11" rx="4" fill="white"/><path d="M57 95H71"/>',
  ],
  [
    '目标',
    /目标|重点|指标|目的|关键|结果|OKR|KPI|goal/i,
    '<circle fill="P" cx="59" cy="70" r="43"/><circle fill="white" cx="59" cy="70" r="31"/><circle fill="A" cx="59" cy="70" r="17"/><path d="M59 70L98 31"/><path fill="T" d="M85 44V29L102 12V27H117L100 44Z"/>',
  ],
  [
    '日程',
    /日程|日期|任务|计划|安排|时间|进度|截止|plan|calendar|agenda/i,
    '<rect x="20" y="27" width="88" height="80" rx="12" fill="white"/><path fill="P" d="M20 50V38Q20 27 32 27H96Q108 27 108 38V50Z"/><path d="M41 19V36M87 19V36"/><circle fill="A" cx="77" cy="77" r="18"/><path d="M69 77L75 83L86 70M35 66H44M35 82H44"/>',
  ],
  [
    '分析',
    /数据|分析|统计|市场|业绩|预算|成本|销售|增长|chart|data/i,
    '<path d="M18 104H112"/><rect x="24" y="72" width="19" height="31" rx="3" fill="T"/><rect x="55" y="57" width="19" height="46" rx="3" fill="A"/><rect x="86" y="42" width="19" height="61" rx="3" fill="P"/><path d="M21 55L46 36L61 42L92 17M75 16L93 16L91 33"/>',
  ],
  [
    '交流',
    /讨论|团队|协作|沟通|分享|对话|交流|会议|会场|会谈|反馈|chat|team/i,
    '<path fill="P" d="M103 51Q116 51 116 65V85Q116 98 103 98H98L99 111L82 98H61Q48 98 48 85V65Q48 51 61 51Z"/><path fill="white" d="M31 23H70Q87 23 87 40V58Q87 75 70 75H46L27 89L29 75Q14 75 14 58V40Q14 23 31 23Z"/><path d="M30 41H71M30 55H56"/><circle fill="A" cx="96" cy="81" r="6"/>',
  ],
  [
    '旅程',
    /旅|游|风景|路线|徒步|户外|探险|山|trip|travel/i,
    '<circle fill="A" cx="81" cy="41" r="20"/><path fill="T" d="M49 97L82 52L115 97Z"/><path fill="P" d="M12 97L49 31L86 97Z"/><path fill="white" d="M31 63L49 31L67 63L56 57L49 66L42 57Z"/><path d="M40 107H87"/>',
  ],
  [
    '礼物',
    /礼|庆|节日|奖|生日|gift|party/i,
    '<rect fill="P" x="26" y="50" width="76" height="56" rx="5"/><path fill="T" d="M64 42C16 42 31 8 48 22Q59 31 64 42Q69 31 80 22C97 8 112 42 64 42Z"/><rect fill="white" x="20" y="42" width="88" height="19" rx="4"/><path fill="A" d="M56 42H72V106H56Z"/>',
  ],
  [
    '健康',
    /健康|运动|体育|爱|关怀|心|医疗|情绪|health|heart/i,
    '<path fill="P" d="M64 106L24 68C-4 36 39 5 64 38C89 5 132 36 104 68Z"/><path d="M19 64H43L52 49L66 79L78 57L85 64H109" stroke="white" stroke-width="6"/><path d="M33 41Q38 36 44 38" stroke="white"/>',
  ],
  [
    '启程',
    /火箭|启动|项目|创业|研发|产品|上线|发布|科技|start|launch|project/i,
    '<path fill="A" d="M42 75Q17 82 17 110Q46 109 53 85Z"/><path fill="P" d="M44 58L16 61L29 45L65 41M70 84L67 112L83 99L87 63"/><path fill="white" d="M35 69Q57 20 108 20Q108 71 59 93Z"/><path fill="P" d="M80 25Q95 20 108 20Q108 33 103 48Z"/><circle fill="T" cx="73" cy="55" r="10"/><path d="M47 81L60 68"/>',
  ],
  [
    '灵感',
    /./,
    '<path fill="A" d="M49 88Q49 80 41 72A34 34 0 1 1 87 72Q79 80 79 88Z"/><path fill="P" d="M49 88H79V99Q79 104 72 104H56Q49 104 49 99Z"/><path d="M59 111H69M64 87V62L54 52M64 62L74 52M17 41L9 39M111 41L119 39M23 68L15 73M105 68L113 73"/><path d="M43 45Q46 34 55 32" stroke="white" stroke-width="6"/>',
  ],
]
export const suggestion = (title: string) =>
  Math.max(
    0,
    stickers.findIndex(([, match]) => match.test(title)),
  )
export function stickerSvg(index: number, palette: number, background: boolean) {
  const [ink, primary, tint, accent] = stickerColors[palette] ?? stickerColors[0]
  const shape = (stickers[index] ?? stickers[0])[2]
    .replaceAll('"P"', '"' + primary + '"')
    .replaceAll('"A"', '"' + accent + '"')
    .replaceAll('"T"', '"' + tint + '"')
  return utf8(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-8 -8 144 144" width="768" height="768">' +
      (background ? '<circle cx="64" cy="64" r="61" fill="' + tint + '"/>' : '') +
      '<g fill="none" stroke="' +
      ink +
      '" stroke-width="4.3" stroke-linecap="round" stroke-linejoin="round">' +
      shape +
      '<path fill="' +
      accent +
      '" stroke-width="2" d="M23 7L26 15L34 18L26 21L23 29L20 21L12 18L20 15Z"/>' +
      '<circle cx="109" cy="108" r="4" stroke-width="2" fill="' +
      accent +
      '"/></g></svg>',
  )
}
