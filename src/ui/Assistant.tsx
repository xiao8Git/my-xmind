import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import {
  ArrowUpRight,
  BookOpen,
  Camera,
  BrainCircuit,
  CalendarRange,
  CalendarClock,
  CheckSquare,
  CircleHelp,
  CircleStop,
  ChevronDown,
  Expand,
  PencilLine,
  CopyPlus,
  FileText,
  FolderTree,
  GitFork,
  Globe,
  Image,
  Images,
  Languages,
  Link2,
  LoaderCircle,
  MessagesSquare,
  Merge,
  Mic,
  Network,
  PanelRight,
  Paperclip,
  PenLine,
  Presentation,
  ScanText,
  Settings2,
  Sparkles,
  SquarePen,
  Trash2,
  WandSparkles,
  Video,
  X,
} from 'lucide-react'
import { editor as e, selected, useSession } from '../core/editor'
import {
  type AgentMode,
  type Depth,
  type Scope,
  type ThinkingStyle,
  thinkingStyles,
  tools,
  scopes,
  languages,
  tones,
  depths,
  titleMode,
  supported,
  defaultScope,
  collectContext,
} from '../core/agent'
import { engines } from '../core/assistant'
import { templates } from '../core/templates'
import { structures } from '../core/model'
import { sketchOutline } from '../core/sketchMap'
import { parseProposal, proposalTree } from '../io/proposals'
import { batchDefaults, type TaskBatch } from '../core/taskEdit'
import { TaskBatchOptions } from './AiTaskUpdate'
import { initialModel, discoverLocal, hasServer, loopback, settings, type ModelConfig } from '../io/ai'
import {
  type AgentJob,
  type Exchange,
  type Progress,
  planRequests,
  runJob,
  exchangeFor,
  INPUT_LIMIT,
  INSTRUCTION_LIMIT,
} from '../io/agent'
import { desktopApp, windowsApp, download } from '../io/bridge'
import { type VisionInput, visionImage, visionTypes, maxImages } from '../io/vision'
import { fileBytes } from '../io/assets'
import {
  acceptedMaterials,
  combineMaterials,
  readMaterial,
  recognize,
  transcribe,
  movieText,
  hasSubtitles,
  subtitleFile,
  type MovieOptions,
  type Material,
} from '../io/material'
import { Button, Dialog, mod } from './common'
import { AiResult, makeReview, type Review } from './AiResult'
import { ModelSetup } from './ModelSetup'
import { readArticle } from '../io/article'
import { isVideoLink } from '../core/captions'
import { VideoInput, type ClipDraft } from './VideoInput'
import { AiArt } from './AiArt'
import { AudioDialog } from './Media'
import { SketchPad, type SketchImage } from './SketchPad'
import './assistant.css'
export { ModelSetup }

const icons = {
  map: Network,
  adapt: CopyPlus,
  summary: FileText,
  ideas: BrainCircuit,
  tasks: CheckSquare,
  update: CalendarClock,
  ask: CircleHelp,
  chat: MessagesSquare,
  explain: BookOpen,
  organize: FolderTree,
  merge: Merge,
  relate: Link2,
  polish: WandSparkles,
  translate: Languages,
  plan: CalendarRange,
  article: SquarePen,
  speech: Presentation,
}
const groups: [string, AgentMode[]][] = [
  ['创建与探索', ['map', 'adapt', 'chat', 'ideas', 'ask', 'explain']],
  ['整理导图', ['summary', 'organize', 'merge', 'relate', 'polish', 'translate']],
  ['计划与写作', ['tasks', 'plan', 'update', 'article', 'speech']],
]
const tips: Record<AgentMode, string> = {
  adapt: '输入新主题和填充要求，例如，沿用读书会的安排，改成摄影社的写生计划…',
  map: '输入一个主题，或添加资料并说明要关注的重点…',
  chat: '例如，把准备阶段拆成几个子主题，再为每个阶段补充注意事项…',
  ideas: '说明拓展方向，也可以留空，由 AI 提议…',
  ask: '关于这份导图，你想知道什么？',
  summary: '可指定字数或关注点，留空提炼重点…',
  explain: '希望面向谁讲解？例如，用一个日常例子解释…',
  merge: '说明合并条件，留空查找同级中指向同一事物的主题…',
  organize: '说明分组依据，例如按项目阶段。留空自动归类…',
  relate: '描述希望发现的关系，例如因果、依赖或前后顺序…',
  polish: '补充改写要求，例如每个标题不超过 12 字…',
  translate: '可指定保留的品牌名和专用术语…',
  update: '根据周报更新已有任务，或输入“把预订教室的截止日推迟两天，进度改到 60%”…',
  tasks: '提取材料中的待办，可补充筛选条件…',
  plan: '填写目标、起始日期和时间约束，或直接拆解所选分支…',
  article: '指定文体、篇幅与读者，例如，写一篇产品介绍…',
  speech: '指定演讲时长、听众和场合…',
}
const examples: Record<AgentMode, string[]> = {
  adapt: [
    '以夏季户外摄影为主题，保留原有的层级和分类',
    '套用这张导图来安排一场新员工培训',
    '用参考材料中的内容填入对应位置，不确定的写待确认',
  ],
  map: [
    '社区春季读书会，策划从选书到现场交流的完整流程',
    '制定一份为期四周的摄影入门学习路线',
    '设计一套面向新员工的入职指南',
  ],
  chat: [
    '给每个一级分支补充两个可落地的举例',
    '将一级分支按事件发生的先后顺序排列',
    '把有关预算的主题移到经费分支下',
    '补充一条“风险与对策”分支，给出三个场景',
  ],
  ideas: ['从容易忽略的风险角度展开', '补充与现有内容不同的三个创意', '给出下周可以执行的具体行动'],
  ask: ['目前还有哪些关键问题没有确定？', '有哪些要按时完成的工作？请标注出处', '哪些内容相互依赖？'],
  summary: ['归纳三条主要结论', '压缩为 100 字以内的进展摘要', '整理为事实、问题和下一步'],
  explain: ['面向初学者，用一个日常案例解释', '列出可能的常见误区', '说明这个概念的适用场景和局限'],
  merge: [
    '只合并标题完全相同的同级主题',
    '找出措辞不同但指向同一事物的同级主题',
    '跨分支查重，保留资料最完整的一项',
  ],
  organize: ['按目标和执行阶段分组', '把讨论同一问题的主题归到一起', '按工作职能归类'],
  relate: ['寻找跨分支的前置依赖', '指出相互支持的要点', '找出原因和结果'],
  polish: ['尽量简短，保留所有数字', '统一为动词开头的短语', '让标题更适合公开演讲'],
  translate: ['保留产品名称和缩写', '使用面向客户的正式表达', '采用专业出版用语'],
  update: ['把已选中的任务标为完成', '将选中任务的截止日推迟两天', '根据材料更新负责人和进度，保留未提及的任务'],
  tasks: ['仅提取明确指派的未完成任务', '提取带截止日期的事项', '整理所有待跟进的行动'],
  plan: ['用未来两周拆解目标，安排起止日期', '把里程碑细分为可交付的工作', '生成一个循序渐进的四周计划'],
  article: ['写一篇 800 字的经验分享', '整理为给团队的项目周报', '写一份结构完整的评审提案'],
  speech: ['五分钟汇报，分为六页', '以提问开场，准备十分钟的分享', '准备一份给新同事的培训讲稿'],
}
const quick: AgentMode[] = ['map', 'chat', 'ideas', 'summary', 'translate', 'tasks']
const localQuick: AgentMode[] = ['map', 'ideas', 'summary', 'tasks', 'ask', 'merge']
const errorText = (err: unknown) =>
  err instanceof Error ? err.message : typeof err === 'string' ? err : '未能处理，请重试。'
const modelText = (config: ModelConfig) => engines[config.engine] + (config.model ? ' · ' + config.model : '')
function service(config: ModelConfig) {
  if (config.engine === 'local') return '离线规则处理 · 不调用模型'
  if (!hasServer(config.engine)) return '在本机系统模型中处理'
  const url = new URL(config.endpoint)
  return (loopback(url) ? '本机接口 ' : '发送到 ') + url.host
}
interface Thread {
  key: string
  config: ModelConfig
  entries: Exchange[]
}

function Welcome({
  mode,
  choose,
  offline,
  connected,
}: {
  mode: AgentMode
  choose: (value: string) => void
  offline: boolean
  connected: () => void
}) {
  const Icon = icons[mode]
  const prompts =
    offline && (mode === 'merge' || mode === 'update')
      ? []
      : offline && mode === 'map'
        ? [
            '活动计划\n会前准备：选书、征集问题、招募领读人。\n现场交流：主题分享、小组讨论、书单交换。\n会后跟进：整理记录、发布书评。',
            '学习英语\n输入：阅读、听力。\n输出：口语、写作。\n复习：词卡、错题回顾。',
          ]
        : examples[mode]
  return (
    <div className="ai-welcome">
      <div className="ai-motif" aria-hidden="true">
        <svg width="244" height="108" viewBox="0 0 244 108" fill="none">
          {[
            [18, '#5278f0'],
            [71, '#32b8a2'],
            [37, '#a072ed'],
            [91, '#ee9845'],
          ].map(([y, color], i) => (
            <g key={i} transform={i < 2 ? '' : 'translate(244 0) scale(-1 1)'}>
              <path d={'M 106 54 C 75 54 85 ' + y + ' 54 ' + y} stroke={String(color)} strokeWidth="2" />
              <rect
                x="6"
                y={Number(y) - 10}
                width="55"
                height="20"
                rx="8"
                fill={String(color)}
                fillOpacity=".15"
              />
              <path
                d={'M 19 ' + y + ' h29'}
                stroke={String(color)}
                strokeWidth="4"
                strokeLinecap="round"
                opacity=".75"
              />
            </g>
          ))}
        </svg>
        <span>
          <Icon size={26} />
        </span>
      </div>
      <h2>
        {offline && !supported(mode, 'local')
          ? '连接模型后使用' + tools[mode]
          : mode === 'map'
            ? '从一个想法开始'
            : tools[mode]}
      </h2>
      <p>
        {offline && mode === 'update'
          ? '在左侧选择任务和更新条件，检查新旧值后应用。若要按周报更新任务，可切换到语言模型。'
          : offline && mode === 'merge'
            ? '在本机查找重复标题，逐组选择保留哪一项。需要按含义比较时可连接语言模型。'
            : offline
              ? '离线整理支持文本、模板和关键词。要自由生成内容，请选择语言模型。'
              : '先生成预览，确认后再应用到导图。'}
      </p>
      {offline && (
        <Button icon={Settings2} className="outline" size={15} onClick={connected}>
          连接语言模型
        </Button>
      )}
      <div className="ai-examples">
        {!!prompts.length && <small>试试这些内容</small>}
        {prompts.map((text) => (
          <button key={text} onClick={() => choose(text)}>
            <span>{text.split('\n')[0]}</span>
            <ArrowUpRight size={15} />
          </button>
        ))}
      </div>
    </div>
  )
}
function Generating({ state, stop }: { state: Progress; stop: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [state.text])
  return (
    <div className="ai-generating">
      <div role="status">
        <LoaderCircle className="spin" size={18} />
        <b>{state.status}</b>
        <Button icon={CircleStop} size={15} onClick={stop}>
          停止
        </Button>
      </div>
      {state.text ? (
        <div className="ai-partial" ref={ref}>
          {state.text}
        </div>
      ) : (
        <div className="ai-progress-lines">
          <i />
          <i />
          <i />
        </div>
      )}
    </div>
  )
}
export function Assistant() {
  const s = useSession(),
    t = selected(s)
  const studio = s.modal === 'aiStudio'
  const [setup, configure] = useState(false)
  const [art, showArt] = useState<'sticker' | 'cutout' | undefined>(s.aiIntent?.art)
  const [voice, showVoice] = useState(false)
  const [clip, enterClip] = useState<{ url: string; text: string }>()
  const [lastClip, rememberClip] = useState<{ url: string; text: string }>()
  const [webpage, openWeb] = useState(false)
  const [address, setAddress] = useState('')
  const [discovering, detect] = useState(desktopApp && settings.engine === 'local')
  const [mode, selectMode] = useState<AgentMode>(s.aiIntent?.mode ?? 'map')
  const [scope, selectScope] = useState<Scope>(defaultScope(mode))
  const [notes, includeNotes] = useState(false)
  const [taskDetails, includeTasks] = useState(false)
  const [batch, setBatch] = useState<TaskBatch>(batchDefaults)
  const [useBatch, chooseBatch] = useState(false)
  const [templateId, setTemplate] = useState(s.aiIntent?.template ?? 0)
  const [thinking, think] = useState<ThinkingStyle>('open')
  const [cards, makeCards] = useState(!!s.aiIntent?.cards)
  const [depth, setDepth] = useState<Depth>('normal')
  const [language, setLanguage] = useState('英语')
  const [tone, setTone] = useState(tones[0])
  const [input, setInput] = useState('')
  const [material, setMaterial] = useState('')
  const [pictures, setPictures] = useState<SketchImage[]>([])
  const [drawing, sketch] = useState<number>()
  const [pendingPhotos, offerPhotos] = useState<File[]>([])
  const outline = useMemo(
    () =>
      mode === 'map' && pictures.length === 1 && pictures[0].sketch
        ? sketchOutline(pictures[0].sketch)
        : undefined,
    [pictures, mode],
  )
  const pictureInput = useRef<HTMLInputElement>(null)
  const [materials, showMaterials] = useState(false)
  const [materialMessage, markSource] = useState('')
  const [failure, fail] = useState('')
  const [progress, report] = useState<Progress>()
  const [result, review] = useState<Review>()
  const [history, keepHistory] = useState<Thread>()
  const [lastQuestion, remember] = useState('')
  const [drag, highlight] = useState(false)
  const running = useRef<AbortController | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const resultSection = useRef<HTMLDivElement>(null)
  const referenceSection = useRef<HTMLDivElement>(null)
  const config = settings
  const engine = config.engine
  const local = engine === 'local'
  const conversation = mode === 'ask' || mode === 'chat'
  const byTitle = titleMode(mode)
  const offlineMerge = mode === 'merge' && local
  const modifyingTitles = byTitle && mode !== 'adapt'
  const batchMode = mode === 'update' && (useBatch || local)
  const noMaterials = modifyingTitles || mode === 'merge' || batchMode
  const transmitDetails = mode === 'update' ? !batchMode && taskDetails : notes
  const context = useMemo(
    () => collectContext(s.doc, s.sid, s.ids, scope, transmitDetails, byTitle, mode === 'update'),
    [s.doc, s.sid, s.ids, scope, transmitDetails, byTitle, mode],
  )
  const materialValue = noMaterials ? '' : material
  const threadKey = JSON.stringify([s.sid, s.ids, scope, notes, mode, materialValue, pictures.map((p) => p.id)])
  const previous = conversation && history?.key === threadKey && history.config === config ? history.entries : []
  const template = mode === 'map' && templateId ? templates[templateId] : undefined
  const ideaMode = mode === 'ideas'
  const needsModel = !!template || (ideaMode && thinking !== 'open')
  const job: AgentJob = {
    options: {
      mode,
      depth,
      language,
      tone,
      instruction: offlineMerge || batchMode ? '' : input,
      batch: batchMode ? batch : undefined,
      material: materialValue,
      template: template ? templateId : undefined,
      style: ideaMode ? thinking : undefined,
      cards: ideaMode && cards,
    },
    base: s.doc,
    context,
    config: batchMode ? initialModel : config,
    node: t,
    previous,
    pictures: batchMode ? [] : pictures,
  }
  const plan = (() => {
    try {
      return { value: planRequests(job) }
    } catch (error) {
      return { error: errorText(error) }
    }
  })()
  const supportedMode =
    supported(mode, engine) && !(needsModel && local) && (batchMode || !pictures.length || hasServer(engine))
  const image = t.image ? fileBytes(t.image.src, s.doc.assets) : undefined
  const busy = !!progress
  const stop = () => running.current?.abort()
  useEffect(() => {
    const ac = new AbortController()
    if (discovering)
      void discoverLocal(ac.signal)
        .catch(() => {})
        .finally(() => {
          if (!ac.signal.aborted) detect(false)
        })
    return () => {
      ac.abort()
      running.current?.abort()
    }
  }, [])
  function select(next: AgentMode) {
    if (!busy && mode !== next) {
      selectMode(next)
      selectScope(defaultScope(next))
      review(undefined)
      fail('')
      remember('')
      setInput('')
      keepHistory(undefined)
      setPictures([])
      offerPhotos([])
      openWeb(false)
      makeCards(false)
      setTemplate(0)
      chooseBatch(false)
      includeTasks(false)
      think('open')
      if (titleMode(next)) showMaterials(next === 'adapt' && !!material.trim())
    }
  }
  useEffect(() => {
    if (!s.aiIntent) return
    if (s.aiIntent.art) showArt(s.aiIntent.art)
    if (s.aiIntent.mode) select(s.aiIntent.mode)
    if (s.aiIntent.cards) {
      makeCards(true)
      selectScope('topic')
      review(undefined)
    }
    if (s.aiIntent.template) {
      setTemplate(s.aiIntent.template)
      selectScope('none')
      review(undefined)
    }
    e.patch({ aiIntent: undefined })
  }, [s.aiIntent])
  useEffect(() => {
    if (result && !studio) requestAnimationFrame(() => resultSection.current?.scrollIntoView({ block: 'nearest' }))
  }, [!!result, studio])
  useEffect(() => {
    if (!materials || busy || noMaterials) return
    const handle = requestAnimationFrame(() => {
      const section = referenceSection.current
      section?.scrollIntoView({ block: 'nearest' })
      const box = section?.closest('.ai-workspace .ai-compose')
      if (box) box.scrollTop = box.scrollHeight
    })
    return () => cancelAnimationFrame(handle)
  }, [materials, materialMessage, busy, noMaterials])
  const insertMaterial = (answer: Material, label: string) => {
    openWeb(false)
    const combined = combineMaterials([{ text: material, partial: false }, answer])
    setMaterial(combined.text)
    showMaterials(true)
    review(undefined)
    markSource(
      combined.partial
        ? '内容过长，仅保留可处理的前段。上限为 12 万字，PDF 最多 120 页。'
        : combined.warning
          ? label + ' · ' + combined.warning
          : label.startsWith('录音转写')
            ? label + '。'
            : label + ' · 请核对内容。',
    )
  }
  async function load(files?: File[], picture?: Uint8Array) {
    if (running.current || noMaterials) return
    const ac = new AbortController()
    running.current = ac
    report({ status: '正在本机读取材料' })
    fail('')
    try {
      if (files) {
        if (files.length > 12) throw new Error('一次最多读取 12 份文件。')
        const parts: Material[] = []
        for (const [i, file] of files.entries()) {
          report({ status: '正在本机读取 · ' + (i + 1) + ' / ' + files.length })
          parts.push(await readMaterial(file, ac.signal))
        }
        if (!ac.signal.aborted) insertMaterial(combineMaterials(parts), files.length + ' 份材料')
      } else {
        const value = await recognize(picture, ac.signal)
        if (value && !ac.signal.aborted) {
          if (!value.text.trim()) throw Error('未识别到文字，请尝试更清晰的图片。')
          insertMaterial(value, picture ? '主题图片' : '图片或 PDF')
        }
      }
    } catch (err) {
      if (!ac.signal.aborted) fail(errorText(err))
    } finally {
      running.current = null
      report(undefined)
    }
  }
  async function addPictures(files: File[] | Uint8Array) {
    if (running.current) return
    const ac = new AbortController()
    running.current = ac
    report({ status: '正在本机准备图片' })
    fail('')
    try {
      const added: VisionInput[] = []
      const input = files instanceof Uint8Array ? [files] : files
      if (pictures.length + input.length > maxImages) throw new Error('每次最多附带 4 张图片。')
      for (const file of input) {
        if (file instanceof File && file.size > 24 * 1024 * 1024) throw new Error('请使用 24 MB 内的图片。')
        const bytes = file instanceof Uint8Array ? file : new Uint8Array(await file.arrayBuffer())
        added.push(await visionImage(bytes, ac.signal))
      }
      if (!ac.signal.aborted) {
        setPictures([...pictures, ...added])
        review(undefined)
      }
    } catch (err) {
      if (!ac.signal.aborted) fail(errorText(err))
    } finally {
      running.current = null
      report(undefined)
    }
  }
  function openClip(url?: string, fromMaterial = false) {
    if (running.current) return
    fail('')
    const provided = url ?? (isVideoLink(input) ? input.trim() : isVideoLink(address) ? address.trim() : '')
    enterClip({
      url: provided || (fromMaterial ? '' : (lastClip?.url ?? '')),
      text: fromMaterial ? material : provided ? '' : (lastClip?.text ?? ''),
    })
  }
  function clipReview(draft: ClipDraft) {
    const dest = { sid: s.sid, tid: t.id, title: t.title }
    const isolated = collectContext(s.doc, s.sid, [], 'none', false)
    const proposal = parseProposal(draft.outline, 'map', isolated, s.doc)
    proposalTree(proposal.answer, 'map', dest.title)
    if (draft.ai) proposal.warnings.push('请核对视频要点和时间。可在「编辑」中修改章节标题和时间。')
    select('map')
    setTemplate(0)
    selectScope('none')
    if (isVideoLink(input)) setInput('')
    openWeb(false)
    setAddress('')
    rememberClip({ url: draft.address ?? '', text: draft.transcript })
    review({
      ...makeReview(s.doc, dest, 'map', isolated, proposal, draft.transcript),
      structure: 'right',
      videoURL: draft.address,
    })
    enterClip(undefined)
    fail('')
  }
  async function web() {
    if (isVideoLink(address)) return openClip(address)
    if (running.current) return
    const ac = new AbortController()
    running.current = ac
    report({ status: '正在提取网页或 PDF 正文' })
    fail('')
    try {
      const value = await readArticle(address, ac.signal)
      if (ac.signal.aborted) return
      insertMaterial(value, 'kind' in value && value.kind === 'pdf' ? '在线 PDF' : '网页正文')
      openWeb(false)
      if (address === input) setInput('')
      setAddress('')
    } catch (error) {
      if (!ac.signal.aborted) fail(errorText(error))
    } finally {
      running.current = null
      report(undefined)
    }
  }
  async function audio(file: File | MovieOptions, language = '', timed = false) {
    if (running.current) return
    showVoice(false)
    const ac = new AbortController()
    running.current = ac
    const sound = file instanceof File
    report({ status: sound ? '正在本机转写录音' : '正在本机提取视频文字' })
    fail('')
    try {
      const answer = sound ? await transcribe(file, language, ac.signal, timed) : await movieText(file, ac.signal)
      if (answer && !ac.signal.aborted)
        insertMaterial(
          answer,
          sound ? '录音转写完成，请特别核对姓名、数字和日期' : answer.warning || '已按时间提取视频文字',
        )
    } catch (error) {
      if (!ac.signal.aborted) fail(errorText(error))
    } finally {
      running.current = null
      report(undefined)
    }
  }
  function receiveFiles(files: File[]) {
    if (busy || !files.length) return
    if (
      files.every(
        (file) => visionTypes.split(',').includes(file.type) || /\.(png|jpe?g|gif|bmp|webp)$/i.test(file.name),
      )
    ) {
      if (files.length > 12) {
        fail('每次最多添加 12 份材料。')
        return
      }
      if (mode === 'adapt') void load(files)
      else if (desktopApp) {
        offerPhotos(files)
        fail('')
      } else void addPictures(files)
    } else void load(files)
  }
  const dropFiles = (ev: DragEvent) => {
    if (!ev.dataTransfer.types.includes('Files')) return
    ev.preventDefault()
    ev.stopPropagation()
    highlight(false)
    if (noMaterials) fail('请切换到“生成导图”等支持参考材料的工具。')
    else receiveFiles([...ev.dataTransfer.files])
  }
  function straightFromSketch() {
    if (!outline || busy) return
    try {
      const dest = { sid: s.sid, tid: t.id, title: t.title }
      const isolated = collectContext(s.doc, s.sid, [], 'none', false)
      const proposal = parseProposal(outline, 'map', isolated, s.doc)
      const tree = proposalTree(proposal.answer, 'map', t.title)
      if (!tree.nodes.length) throw new Error('请补充分支。')
      fail('')
      review({ ...makeReview(s.doc, dest, 'map', isolated, proposal, ''), picture: pictures[0], keepSketch: true })
    } catch (error) {
      fail(errorText(error))
    }
  }
  const run = async () => {
    if (running.current || discovering || (!batchMode && pendingPhotos.length) || (!canDo && supportedMode)) return
    if (mode === 'map' && isVideoLink(input) && !material.trim() && !pictures.length) return openClip(input.trim())
    if (!supportedMode) {
      configure(true)
      return
    }
    if (plan.error) {
      fail(plan.error)
      return
    }
    const ac = new AbortController()
    running.current = ac
    fail('')
    report({ status: local || batchMode ? '正在本机整理' : '正在连接模型' })
    try {
      const proposal = await runJob(job, ac.signal, report)
      if (ac.signal.aborted) return
      const dest = { sid: s.sid, tid: t.id, title: t.title }
      review({
        ...makeReview(s.doc, dest, mode, context, proposal, materialValue),
        picture: batchMode ? undefined : pictures[0],
        ...(mode === 'update' && s.view === 'gantt' ? { gantt: true } : {}),
        ...(template ? { template: templateId, structure: template.structure, theme: template.theme } : {}),
        ...(ideaMode && cards ? { where: 'cards' } : {}),
      })
      if (conversation) {
        keepHistory({ key: threadKey, config, entries: [...previous, exchangeFor(job, proposal)].slice(-10) })
        remember(input)
        setInput('')
      }
    } catch (err) {
      if (!ac.signal.aborted) fail(errorText(err))
    } finally {
      if (ac.signal.aborted) fail('已停止，导图未变动。')
      running.current = null
      report(undefined)
    }
  }
  const fileEvents = {
    onDragOver: (ev: DragEvent) => {
      if (!ev.dataTransfer.types.includes('Files')) return
      ev.preventDefault()
      ev.stopPropagation()
      highlight(true)
    },
    onDragLeave: (ev: DragEvent) => {
      if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) highlight(false)
    },
    onDrop: dropFiles,
  }
  function choose(value: string) {
    setInput(value)
    fail('')
    composer.current?.focus()
  }
  function continueWith(text: string) {
    select('map')
    selectScope('none')
    setTemplate(0)
    setInput('')
    setPictures([])
    setMaterial(text.slice(0, INPUT_LIMIT))
    markSource('来自上次预览')
    showMaterials(true)
  }
  function clearThread() {
    keepHistory(undefined)
    remember('')
    setInput('')
    fail('')
    review(undefined)
  }
  function modeButton(k: AgentMode) {
    const active = mode === k
    return (
      <Button
        size={16}
        icon={icons[k]}
        key={k}
        disabled={busy}
        active={active}
        data-mode={k}
        onClick={() => select(k)}
      >
        {k === 'ask' && local ? '分支检索' : tools[k]}
      </Button>
    )
  }
  const open = () => e.ai()
  const connect = () => configure(true)
  function closeSetup() {
    configure(false)
    if (
      settings.engine !== config.engine ||
      settings.endpoint !== config.endpoint ||
      settings.model !== config.model
    ) {
      keepHistory(undefined)
      remember('')
      if (material) showMaterials(true)
      if (pictures.length && hasServer(config.engine)) {
        setPictures([])
        fail('已切换模型。为防止误发，请重新选择要发送的图片。')
        return
      }
    }
    fail('')
  }
  const changeReview = (patch: Partial<Review>) => review((prev) => (prev ? { ...prev, ...patch } : prev))
  const clearReview = () => review(undefined)
  const requests = plan.value?.count ?? 0
  const historyCount = (plan.value?.history.length ?? 0) / 2
  const canDo =
    !!input.trim() ||
    !(
      ((mode === 'adapt' || (mode === 'update' && !batchMode && !pictures.length)) && !material.trim()) ||
      ['chat', 'ask'].includes(mode) ||
      (mode === 'map' && !material.trim() && !pictures.length && scope === 'none')
    )
  const prompt =
    local && mode === 'ask'
      ? '输入一个关键词…'
      : conversation && previous.length
        ? '继续追问或提出新的修改要求…'
        : tips[mode]
  const configButton = (
    <button
      className="ai-config"
      type="button"
      disabled={busy || discovering}
      onClick={connect}
      title={modelText(config)}
    >
      {discovering ? <LoaderCircle className="spin" size={16} /> : <Sparkles size={16} />}
      <span>{discovering ? '正在查找本机模型…' : modelText(config)}</span>
      <Settings2 size={16} />
    </button>
  )
  const output = (
    <div className="ai-response" ref={resultSection}>
      {progress ? (
        <Generating state={progress} stop={stop} />
      ) : result ? (
        <AiResult
          review={result}
          change={changeReview}
          close={clearReview}
          busy={busy}
          studio={studio}
          continueWith={continueWith}
        />
      ) : studio ? (
        <Welcome mode={mode} choose={choose} offline={local || batchMode} connected={connect} />
      ) : null}
    </div>
  )
  const content = (
    <div className="ai-compose">
      {studio && (
        <div className="ai-mode-title">
          <div>
            <h3>{tools[mode]}</h3>
            <small>{t.title || '未命名主题'}</small>
          </div>
          {!byTitle && mode !== 'merge' && mode !== 'update' && (
            <Button
              size={14}
              icon={PencilLine}
              disabled={busy || pictures.length >= maxImages}
              className="outline"
              onClick={() => sketch(-1)}
            >
              手绘草图
            </Button>
          )}
        </div>
      )}
      {configButton}
      {!studio && (
        <div className="ai-actions">
          {(local ? localQuick : quick).map(modeButton)}
          {!(local ? localQuick : quick).includes(mode) && modeButton(mode)}
          <Button icon={Expand} size={15} disabled={busy} onClick={open}>
            全部工具
          </Button>
        </div>
      )}
      <div className="ai-scope">
        <label>
          <GitFork size={15} />
          读取范围
        </label>
        <select
          aria-label="AI 读取范围"
          value={scope}
          disabled={busy}
          onChange={(ev) => {
            selectScope(ev.target.value as Scope)
            fail('')
          }}
        >
          {(Object.keys(scopes) as Scope[])
            .filter(
              (k) =>
                !(
                  (k === 'none' &&
                    (byTitle ||
                      mode === 'organize' ||
                      mode === 'merge' ||
                      mode === 'update' ||
                      mode === 'relate')) ||
                  ((mode === 'adapt' || mode === 'merge') && k === 'book')
                ),
            )
            .map((k) => (
              <option key={k} value={k}>
                {scopes[k]}
              </option>
            ))}
        </select>
      </div>
      {scope !== 'none' && (
        <div className="ai-sources">
          <details>
            <summary>
              {context.refs.length} 个主题 · 查看内容 <ChevronDown size={12} />
            </summary>
            <pre>{context.text}</pre>
          </details>
          {!byTitle && !offlineMerge && !batchMode && (
            <label>
              <input
                type="checkbox"
                disabled={busy}
                checked={transmitDetails}
                onChange={(ev) => (mode === 'update' ? includeTasks : includeNotes)(ev.target.checked)}
              />
              {mode === 'update' ? '含任务详情' : '含备注、标签和任务'}
            </label>
          )}
        </div>
      )}
      {mode === 'update' && (
        <>
          {!local && (
            <div className="ai-depth" aria-label="更新方式">
              <button
                aria-pressed={!batchMode}
                disabled={busy}
                onClick={() => {
                  chooseBatch(false)
                  review(undefined)
                  fail('')
                }}
              >
                按要求更新
              </button>
              <button
                aria-pressed={batchMode}
                disabled={busy}
                onClick={() => {
                  chooseBatch(true)
                  review(undefined)
                  fail('')
                }}
              >
                本机批量
              </button>
            </div>
          )}
          {batchMode ? (
            <TaskBatchOptions
              value={batch}
              change={(next) => {
                setBatch(next)
                fail('')
              }}
              busy={busy}
            />
          ) : (
            <div className="ai-template">
              <small>
                只调整已有主题。用周报或要求更新进度、负责人、日期和前置任务。勾选「含任务详情」才会把原进度等任务信息发给模型，备注和标签不随主题发送。
              </small>
            </div>
          )}
        </>
      )}
      {mode === 'merge' && (
        <div className="ai-template">
          <small>
            {offlineMerge ? '离线比较同级标题，忽略全半角、大小写和多余空格。' : '可比较措辞不同的主题。'}
            在副本中合并分支，保留主项标题和样式。遇到附件、外框等冲突会提示并跳过。
          </small>
        </div>
      )}
      {mode === 'adapt' && (
        <div className="ai-template">
          <small>
            在副本中按新主题填写标题，沿用原图样式和分支位置。审阅时可去除旧备注、任务和附件。单独导出时会移除跨画布跳转。
          </small>
        </div>
      )}
      {mode === 'map' && (
        <div className="ai-template">
          <div className="ai-scope">
            <label>AI 模板</label>
            <select
              aria-label="AI 模板"
              disabled={busy}
              value={templateId}
              onChange={(ev) => {
                setTemplate(Number(ev.target.value))
                review(undefined)
                fail('')
              }}
            >
              <option value={0}>自由生成</option>
              {templates.slice(1).map((t, i) => (
                <option value={i + 1} key={t.name}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          {template && (
            <small>
              {structures[template.structure][0]} · {template.branches.map(([name]) => name).join('、')}
            </small>
          )}
        </div>
      )}
      {ideaMode && (
        <div className="ai-template">
          <div className="ai-scope">
            <label>创意方法</label>
            <select
              aria-label="创意方法"
              value={thinking}
              disabled={busy}
              onChange={(ev) => {
                think(ev.target.value as ThinkingStyle)
                review(undefined)
                fail('')
              }}
            >
              {Object.entries(thinkingStyles).map(([key, [name]]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          {thinking !== 'open' && <small>{thinkingStyles[thinking][1]}</small>}
          <label>
            <input
              type="checkbox"
              disabled={busy}
              checked={cards}
              onChange={(ev) => {
                makeCards(ev.target.checked)
                review(undefined)
              }}
            />
            将想法做成头脑风暴便签
          </label>
        </div>
      )}
      {modifyingTitles ? (
        <div className="ai-scope">
          <label>{mode === 'translate' ? '目标语言' : '改写风格'}</label>
          {mode === 'translate' ? (
            <select
              aria-label="目标语言"
              disabled={busy}
              value={language}
              onChange={(ev) => setLanguage(ev.target.value)}
            >
              {languages.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          ) : (
            <select aria-label="改写风格" disabled={busy} value={tone} onChange={(ev) => setTone(ev.target.value)}>
              {tones.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          )}
        </div>
      ) : (
        !local &&
        !['organize', 'merge', 'relate', 'tasks', 'update', 'adapt'].includes(mode) && (
          <div className="ai-depth" aria-label="详细程度">
            {(Object.keys(depths) as Depth[]).map((k) => (
              <button key={k} disabled={busy} aria-pressed={depth === k} onClick={() => setDepth(k)}>
                {depths[k]}
              </button>
            ))}
          </div>
        )
      )}
      {conversation && previous.length > 0 && (
        <details className="ai-history">
          <summary>
            对话记录 · {previous.length} 轮 <ChevronDown size={12} />
          </summary>
          <div>
            {previous.map((entry, i) => (
              <div key={i}>
                <b>{entry.question}</b>
                <p>{entry.answer}</p>
              </div>
            ))}
          </div>
          <Button icon={Trash2} size={14} disabled={busy} onClick={clearThread}>
            清空对话
          </Button>
          <Button icon={PenLine} size={14} disabled={busy} onClick={() => choose(lastQuestion)}>
            编辑上次问题
          </Button>
        </details>
      )}
      <div className="ai-composer" hidden={offlineMerge || batchMode}>
        <textarea
          rows={studio ? 5 : 4}
          aria-label="助手输入"
          ref={composer}
          value={input}
          readOnly={busy}
          maxLength={INSTRUCTION_LIMIT}
          placeholder={prompt}
          onPaste={(ev) => {
            if (busy) return
            if (ev.clipboardData.files.length && !noMaterials) {
              ev.preventDefault()
              receiveFiles([...ev.clipboardData.files])
            } else if (
              input.length -
                ev.currentTarget.selectionEnd +
                ev.currentTarget.selectionStart +
                ev.clipboardData.getData('text/plain').length >
              INSTRUCTION_LIMIT
            ) {
              ev.preventDefault()
              if (noMaterials) fail('补充要求最多 4000 字，请缩短后粘贴。')
              else if (!ev.clipboardData.getData('text/plain').trim()) fail('剪贴板中没有文字。')
              else
                insertMaterial(
                  { text: ev.clipboardData.getData('text/plain'), partial: false },
                  '长文本已转为参考材料',
                )
            }
          }}
          onChange={(ev) => {
            setInput(ev.target.value)
            fail('')
          }}
          onKeyDown={(ev) => {
            if (!ev.nativeEvent.isComposing && ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) {
              ev.preventDefault()
              void run()
            }
          }}
        />
        {!noMaterials && (
          <div className={'ai-files' + (desktopApp ? ' mac' : '')}>
            <input
              hidden
              type="file"
              ref={fileInput}
              multiple
              accept={acceptedMaterials}
              onChange={(ev) => {
                const files = [...(ev.target.files ?? [])]
                ev.target.value = ''
                if (files.length) void load(files)
              }}
            />
            <Button
              icon={Paperclip}
              size={14}
              disabled={busy}
              tip="添加 PDF、文本、Office 或导图文件"
              onClick={() => fileInput.current?.click()}
            >
              导入文件
            </Button>
            {desktopApp && (
              <Button
                icon={ScanText}
                size={14}
                disabled={busy}
                tip="在本机提取图片和 PDF 文字"
                onClick={() => (windowsApp ? fileInput.current?.click() : void load())}
              >
                识字 / PDF
              </Button>
            )}
            <input
              type="file"
              hidden
              multiple
              ref={pictureInput}
              accept={visionTypes}
              data-vision-input=""
              onChange={(ev) => {
                const files = [...(ev.target.files ?? [])]
                ev.target.value = ''
                if (files.length) void addPictures(files)
              }}
            />
            {mode !== 'adapt' && (
              <Button
                icon={Camera}
                size={14}
                disabled={busy || pictures.length >= maxImages}
                tip="选择要发给视觉模型的图片"
                onClick={() => pictureInput.current?.click()}
              >
                AI 读图
              </Button>
            )}
            <Button
              icon={Globe}
              size={14}
              disabled={busy}
              active={webpage}
              onClick={() => {
                if (!webpage && /^https:\/\/\S+$/.test(input)) setAddress(input)
                openWeb(!webpage)
              }}
            >
              读取网页
            </Button>
            {!studio && (
              <Button
                size={14}
                icon={Video}
                data-video-input
                tip="YouTube 链接或字幕生成导图"
                disabled={busy}
                onClick={() => openClip()}
              >
                视频成图
              </Button>
            )}
            {desktopApp && (
              <Button
                icon={Mic}
                size={14}
                disabled={busy}
                tip="录音、导入音频或提取视频语音和画面文字"
                onClick={() => showVoice(true)}
              >
                语音转写
              </Button>
            )}
            <Button
              icon={FileText}
              size={14}
              tip="粘贴长文本或查看材料"
              active={materials}
              disabled={busy}
              onClick={() => showMaterials(!materials)}
            >
              {material
                ? '材料 · ' +
                  (material.length > 9999 ? (material.length / 10000).toFixed(1) + '万' : material.length)
                : '参考材料'}
            </Button>
          </div>
        )}
        {(image || !studio) && !byTitle && mode !== 'merge' && (
          <div className="ai-files topic">
            {!studio && (
              <Button
                size={14}
                icon={PencilLine}
                disabled={busy || pictures.length >= maxImages}
                onClick={() => sketch(-1)}
              >
                手绘草图
              </Button>
            )}
            {image && desktopApp && (
              <Button
                icon={Image}
                size={14}
                tip="在本机识别所选主题中的图片文字"
                disabled={busy}
                onClick={() => void load(undefined, image)}
              >
                主题图识字
              </Button>
            )}
            {image && (
              <Button
                icon={Camera}
                size={14}
                disabled={busy || pictures.length >= maxImages}
                tip="把所选主题的图片交给视觉模型"
                onClick={() => void addPictures(image)}
              >
                理解主题图
              </Button>
            )}
          </div>
        )}
      </div>
      {!batchMode && !!pendingPhotos.length && (
        <div className="ai-choice">
          <div>
            <b>处理这 {pendingPhotos.length} 张图片</b>
            <Button size={13} icon={X} tip="取消添加图片" onClick={() => offerPhotos([])} />
          </div>
          <small>本机识字只提取文字。AI 读图会在点击生成时发送图片给视觉模型。</small>
          <div>
            <Button
              disabled={busy}
              className="outline"
              icon={ScanText}
              size={14}
              onClick={() => {
                offerPhotos([])
                void load(pendingPhotos)
              }}
            >
              本机识字
            </Button>
            <Button
              disabled={busy || pendingPhotos.length + pictures.length > maxImages}
              className="outline"
              icon={Camera}
              size={14}
              onClick={() => {
                offerPhotos([])
                void addPictures(pendingPhotos)
              }}
            >
              AI 读图
            </Button>
          </div>
        </div>
      )}
      {webpage && !noMaterials && (
        <div className="ai-web">
          <div className="ai-model-line">
            <input
              type="url"
              autoComplete="off"
              value={address}
              disabled={busy}
              aria-label="公开网页地址"
              placeholder="https://…"
              onChange={(ev) => setAddress(ev.target.value)}
            />
            <Button className="outline" size={14} disabled={busy || !address.trim()} onClick={() => void web()}>
              {isVideoLink(address) ? '视频成图' : '读取正文'}
            </Button>
          </div>
          <small>
            {isVideoLink(address)
              ? '打开视频转导图，可使用已有字幕。'
              : '支持静态网页和 PDF 直链。读取会访问此地址，不登录或运行网页脚本。'}
          </small>
        </div>
      )}
      {!batchMode && !!pictures.length && (
        <div className="ai-images">
          {pictures.map((p, i) => (
            <span key={p.id}>
              {p.sketch ? (
                <button
                  type="button"
                  className="edit-sketch"
                  disabled={busy}
                  onClick={() => sketch(i)}
                  aria-label="编辑草图"
                >
                  <img src={p.url} alt="草图" />
                  <PencilLine size={12} />
                </button>
              ) : (
                <img src={p.url} alt={'待发送图片 ' + (i + 1)} />
              )}
              <Button
                size={12}
                icon={X}
                disabled={busy}
                tip={'移除第 ' + (i + 1) + ' 张图片'}
                onClick={() => setPictures(pictures.filter((pic) => pic.id !== p.id))}
              />
            </span>
          ))}
          {outline && (
            <Button
              className="outline"
              disabled={busy}
              icon={Network}
              size={14}
              onClick={straightFromSketch}
              tip="仅按画板文字和连线转换，不发送数据"
            >
              本机直接成图
            </Button>
          )}
          <small>
            {outline
              ? '本机转换仅使用草图的文字与连线。点击下方 AI 生成按钮时才会发送图片。'
              : hasServer(engine)
                ? '生成时会将上方图片发送给模型。请先确认模型支持视觉。'
                : '需要连接视觉模型。选择模型后，请确认上方图片可以发送。'}
          </small>
        </div>
      )}
      {!noMaterials && materials && (
        <div className="ai-material" ref={referenceSection}>
          <div className="row">
            <b>参考材料</b>
            <Button
              size={14}
              icon={Trash2}
              disabled={busy}
              tip="清空参考材料"
              onClick={() => {
                setMaterial('')
                showMaterials(false)
                markSource('')
              }}
            />
          </div>
          <textarea
            aria-label="参考材料"
            value={material}
            readOnly={busy}
            rows={6}
            maxLength={INPUT_LIMIT}
            placeholder="粘贴长文本，或拖入文档。最多 12 万字…"
            onPaste={(ev) => {
              if (busy) return
              if (ev.clipboardData.files.length) {
                ev.preventDefault()
                receiveFiles([...ev.clipboardData.files])
                return
              }
              const field = ev.currentTarget
              if (
                material.length -
                  (field.selectionEnd - field.selectionStart) +
                  ev.clipboardData.getData('text/plain').length >
                INPUT_LIMIT
              ) {
                ev.preventDefault()
                fail('粘贴内容超出 12 万字，未覆盖现有材料。请分批粘贴。')
              }
            }}
            onChange={(ev) => {
              setMaterial(ev.target.value)
              markSource('')
              fail('')
            }}
          />
          {hasSubtitles(material) && (
            <div className="row">
              <button
                className="text-btn"
                disabled={busy}
                onClick={() => {
                  try {
                    void download(
                      '语音字幕.srt',
                      new TextEncoder().encode(subtitleFile(material)),
                      'application/x-subrip',
                    ).catch(e.error)
                  } catch (error) {
                    e.error(error)
                  }
                }}
              >
                导出 SRT 字幕
              </button>
              <button type="button" className="text-btn" disabled={busy} onClick={() => openClip('', true)}>
                按字幕成图
              </button>
            </div>
          )}
          {materialMessage && <small>{materialMessage}</small>}
        </div>
      )}
      {failure && (
        <small className="danger" role="alert">
          {failure}
        </small>
      )}
      <div className="ai-run">
        <small>
          {service(job.config)}
          {materialValue ? ' · 材料 ' + materialValue.length + ' 字' : ''}
          {!batchMode && pictures.length ? ' · 附 ' + pictures.length + ' 张图' : ''}
          {historyCount ? ' · 读取最近 ' + historyCount + ' 轮对话' : ''}
          {requests > 1 ? ' · 将分 ' + requests + ' 次请求' : ''}
        </small>
        {local && supportedMode && (
          <small>
            {batchMode ? '按周报更新可' : offlineMerge ? '按含义查重可' : '离线整理使用关键词和模板。'}
            <button className="text-btn" disabled={busy} onClick={connect}>
              连接语言模型
            </button>
          </small>
        )}
        {!busy && supportedMode && canDo && plan.error && !failure && (
          <small className="danger">{plan.error}</small>
        )}
        {busy ? (
          <Button className="outline wide" icon={CircleStop} size={16} onClick={stop}>
            停止生成
          </Button>
        ) : (
          <Button
            className="primary wide"
            icon={supportedMode ? Sparkles : Settings2}
            size={16}
            disabled={discovering || (!batchMode && !!pendingPhotos.length) || (supportedMode && !canDo)}
            onClick={() => void run()}
          >
            {!supportedMode
              ? '连接语言模型'
              : batchMode
                ? '预览任务变更'
                : offlineMerge
                  ? '查找重复项'
                  : local
                    ? '开始整理'
                    : conversation && previous.length
                      ? '继续对话'
                      : result
                        ? '重新生成'
                        : '生成预览'}
            <kbd>{mod}↵</kbd>
          </Button>
        )}
      </div>
    </div>
  )
  if (studio && art) return <AiArt initial={art} close={() => showArt(undefined)} modelChanged={closeSetup} />
  if (drawing !== undefined)
    return (
      <SketchPad
        initial={pictures[drawing]?.sketch}
        close={() => sketch(undefined)}
        done={(image) => {
          setPictures((prev) => (drawing < 0 ? [...prev, image] : prev.map((p, i) => (i === drawing ? image : p))))
          review(undefined)
          fail('')
          sketch(undefined)
        }}
      />
    )
  if (clip)
    return (
      <VideoInput
        initial={clip.url}
        initialText={clip.text}
        config={config}
        service={service(config)}
        close={() => enterClip(undefined)}
        preview={clipReview}
      />
    )
  if (voice)
    return (
      <AudioDialog
        movie={(settings) => void audio(settings)}
        transcribe={(file, language, timed) => void audio(file, language, timed)}
        close={() => showVoice(false)}
      />
    )
  if (setup) return <ModelSetup close={closeSetup} />
  return studio ? (
    <Dialog title="AI 创作台" width={1160} className="ai-studio" close={() => e.show(null)}>
      <div className={'ai-workspace' + (drag ? ' drag' : '')} {...fileEvents}>
        <nav aria-label="AI 工具">
          {groups.map(([name, modes]) => (
            <div key={name}>
              <h3>{name}</h3>
              {modes.map(modeButton)}
              {modes.includes('map') && (
                <Button
                  size={16}
                  icon={Video}
                  data-clip-menu
                  tip="YouTube 链接或字幕生成导图"
                  disabled={busy}
                  onClick={() => openClip()}
                >
                  视频成图
                </Button>
              )}
              {modes.includes('map') && (
                <Button size={16} icon={Images} data-ai-art disabled={busy} onClick={() => showArt('sticker')}>
                  主题配图
                </Button>
              )}
            </div>
          ))}
          <Button size={15} icon={PanelRight} onClick={() => e.show(null)}>
            收回侧栏
          </Button>
        </nav>
        {content}
        {output}
        {drag && <div className="ai-drop">松开以添加参考材料</div>}
      </div>
    </Dialog>
  ) : (
    <div className="ai-sidebar" {...fileEvents}>
      <Button className="ai-expand" icon={Expand} size={16} onClick={open}>
        打开 AI 创作台 <kbd>{mod}⇧I</kbd>
      </Button>
      {content}
      {(result || progress) && output}
      {drag && <div className="ai-drop">松开以添加参考材料</div>}
    </div>
  )
}
