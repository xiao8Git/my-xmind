import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import {
  Check,
  CircleStop,
  Download,
  ImagePlus,
  LoaderCircle,
  Palette,
  Network,
  RotateCcw,
  Scan,
  Settings2,
  Sparkles,
  WandSparkles,
} from 'lucide-react'
import { editor as e } from '../core/editor'
import { stickers, stickerColors, stickerSvg, suggestion } from '../core/stickers'
import { engines } from '../core/assistant'
import { settings, hasServer, loopback } from '../io/ai'
import {
  artStyles,
  describeArt,
  generateIllustration,
  pictureServer,
  rememberPictureServer,
  requestImage,
  imageEndpoint,
  type ArtStyle,
} from '../io/art'
import { fromBase64, imageURL, toBase64 } from '../io/assets'
import { download, macApp } from '../io/bridge'
import { applyArtwork, placeArtwork, setRoutes } from '../io/files'
import { produce } from 'immer'
import { indexTree } from '../core/tree'
import { pathsAround } from '../view/relations'
import { layout } from '../view/layout'
import { Graph } from './AiResult'
import { id } from '../core/model'
import {
  addStickerBorder,
  extractSubject,
  removeBackground,
  pngData,
  readPhoto,
  pixelsOf,
  assertVisible,
  keepProportions,
  type SamplePoint,
} from '../io/photo'
import { visionTypes } from '../io/vision'
import { Button, Dialog, Row, Toggle } from './common'
import { ModelSetup } from './ModelSetup'
import './art.css'

type Tab = 'sticker' | 'draw' | 'service' | 'cutout'
const tabs: [Tab, string][] = [
  ['sticker', '内置贴纸'],
  ['draw', 'AI 画图'],
  ['service', '图像服务'],
  ['cutout', '去背景'],
]
type Photo = { name: string; canvas: HTMLCanvasElement }
type Processing = 'none' | 'pick' | 'vision'
function errorMessage(err: unknown) {
  return err instanceof Error ? err.message : typeof err === 'string' ? err : '无法处理这张图片。'
}
function caption(url: string) {
  try {
    const dest = new URL(url)
    return (loopback(dest) ? '本机接口 ' : '发送到 ') + dest.host
  } catch {
    return '请填写完整网址。'
  }
}
function imageDestination(raw: string) {
  try {
    return caption(imageEndpoint(raw))
  } catch {
    return '请检查图像服务地址。'
  }
}
export function AiArt({
  initial,
  close,
  modelChanged,
}: {
  initial: 'sticker' | 'cutout'
  close: () => void
  modelChanged: () => void
}) {
  const [target] = useState(() => e.node)
  const [sheet] = useState(() => e.sheet)
  const [source] = useState(() => e.get().doc)
  const [previewPath] = useState(() => 'resources/' + id() + '.png')
  const [map, seeMap] = useState(false)
  const [reroute, avoid] = useState(false)
  const large = useMemo(() => indexTree(sheet.rootTopic, true).size > 2500, [sheet])
  const [original] = useState(() => target.image && imageURL(target.image.src, e.get().doc.assets))
  const [tab, select] = useState<Tab>(initial)
  const [motif, pick] = useState(() => suggestion(target.title))
  const [palette, paint] = useState(0)
  const [disc, setDisc] = useState(false)
  const [prompt, write] = useState(() => target.title.slice(0, 1000))
  const [previous, recall] = useState<string>()
  const [style, setStyle] = useState<ArtStyle>('手账贴纸')
  const [server, setServer] = useState(pictureServer)
  const [transparent, makeTransparent] = useState(false)
  const [config, configure] = useState(false)
  const [photo, setPhoto] = useState<Photo>()
  const [recent, keepRecent] = useState<Photo[]>([])
  const [subject, setSubject] = useState<HTMLCanvasElement>()
  const [method, process] = useState<Processing>('none')
  const [tolerance, adjust] = useState(12)
  const [sample, place] = useState<SamplePoint>()
  const [outline, border] = useState(false)
  const [compare, showOriginal] = useState(false)
  const [keep, keepSize] = useState(!!(target.image?.width && target.image.height))
  const [width, setWidth] = useState(120)
  const [status, setStatus] = useState('')
  const [error, fail] = useState('')
  const [done, informed] = useState('')
  const busy = !!status
  const pending = useRef<AbortController | null>(null)
  const localFile = useRef<HTMLInputElement>(null)
  const preview = useRef<HTMLCanvasElement>(null)
  const hasModel = settings.engine !== 'local'
  const tiles = useMemo(
    () => stickers.map((_, i) => 'data:image/svg+xml;base64,' + toBase64(stickerSvg(i, palette, disc))),
    [palette, disc],
  )
  const processed = useMemo(() => {
    if (!photo) return
    try {
      let out = photo.canvas
      if (method === 'pick') out = removeBackground(out, tolerance, sample)
      if (method === 'vision' && subject) out = subject
      if (outline) out = addStickerBorder(out, '#fff')
      if (keep && target.image?.width && target.image.height)
        out = keepProportions(out, target.image.width, target.image.height)
      return { canvas: out }
    } catch (err) {
      return { error: errorMessage(err) }
    }
  }, [photo, outline, method, subject, tolerance, sample, keep, target])
  const canvas = processed?.canvas
  const picking = tab === 'cutout' && method === 'pick'
  const display = compare || !canvas ? photo?.canvas : canvas
  const displayWidth = keep && target.image?.width ? target.image.width : width
  const displayHeight =
    keep && target.image?.height
      ? target.image.height
      : canvas
        ? Math.max(1, Math.round((displayWidth * canvas.height) / canvas.width))
        : 0
  const proposed = useMemo(() => {
    if (!displayHeight || large) return
    return produce(sheet, (draft) => {
      const node = indexTree(draft.rootTopic).get(target.id)?.node
      if (node) placeArtwork(node, 'xap:' + previewPath, displayWidth, displayHeight)
    })
  }, [sheet, target, displayWidth, displayHeight, previewPath, large])
  const routes = useMemo(
    () => (proposed?.relationships?.length ? pathsAround(layout(proposed), target.id) : undefined),
    [proposed, target],
  )
  const illustrated = useMemo(() => {
    if (!proposed || !map || !canvas) return
    const illustrated = reroute && routes?.size ? produce(proposed, (draft) => setRoutes(draft, routes)) : proposed
    return { ...source, sheets: [illustrated], assets: { ...source.assets, [previewPath]: pngData(canvas) } }
  }, [map, canvas, source, proposed, previewPath, reroute, routes])
  useEffect(() => {
    const el = preview.current
    if (!display || !el) return
    el.width = display.width
    el.height = display.height
    el.getContext('2d')?.drawImage(display, 0, 0)
  }, [display, config, illustrated])
  function clearEdits() {
    process('none')
    setSubject(undefined)
    place(undefined)
    showOriginal(false)
    fail('')
    informed('')
    border(false)
  }
  function show(next: Photo) {
    clearEdits()
    setPhoto(next)
    setWidth(Math.max(36, Math.min(160, Math.round((180 * next.canvas.width) / next.canvas.height))))
  }
  async function job(text: string, work: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return
    const ac = new AbortController()
    pending.current = ac
    setStatus(text)
    fail('')
    informed('')
    try {
      await work(ac.signal)
    } catch (err) {
      if (!ac.signal.aborted) fail(errorMessage(err))
    } finally {
      if (pending.current === ac) {
        pending.current = null
        setStatus('')
      }
    }
  }
  function stop() {
    pending.current?.abort()
    pending.current = null
    setStatus('')
    informed('已停止')
  }
  function loadOriginal() {
    if (!original) return
    void job('读取主题附图', async (signal) => {
      const canvas = await readPhoto(fromBase64(original.slice(original.indexOf(',') + 1)), signal)
      show({ name: '主题原图', canvas })
    })
  }
  function loadFile(file: File) {
    void job('读取图片', async (signal) => {
      if (file.size > 24 * 1024 * 1024) throw new Error('请选择 24 MB 以内的图片。')
      const canvas = await readPhoto(new Uint8Array(await file.arrayBuffer()), signal)
      show({ name: '本机图片', canvas })
      select('cutout')
    })
  }
  useEffect(() => {
    if (initial === 'cutout' && original) loadOriginal()
    return () => {
      pending.current?.abort()
      pending.current = null
    }
  }, [])
  useEffect(() => {
    if (tab !== 'sticker') return
    const ac = new AbortController()
    void readPhoto(stickerSvg(motif, palette, disc), ac.signal)
      .then((canvas) => {
        if (ac.signal.aborted) return
        show({ name: stickers[motif][0] + '贴纸', canvas })
        setWidth(112)
      })
      .catch((err) => {
        if (!ac.signal.aborted) fail(errorMessage(err))
      })
    return () => ac.abort()
  }, [motif, palette, disc, tab])
  function suggest() {
    void job('正在扩写画面描述', async (signal) => {
      const text = await describeArt(prompt, style, signal)
      signal.throwIfAborted()
      recall(prompt)
      write(text.slice(0, 5000))
      informed('提示词已生成，可修改后再绘制。')
    })
  }
  function render() {
    if (tab === 'draw' && !hasModel) {
      configure(true)
      return
    }
    void job(tab === 'service' ? '正在请求图像服务' : '正在用语言模型绘制', async (signal) => {
      if (tab === 'service') rememberPictureServer(server)
      const bytes =
        tab === 'service'
          ? await requestImage(prompt, transparent, server, signal)
          : await generateIllustration(prompt, style, signal)
      const canvas = await readPhoto(bytes, signal)
      assertVisible(pixelsOf(canvas))
      const result = { name: tab === 'service' ? '图像服务生成' : 'AI 矢量插画', canvas }
      keepRecent((prev) => [result, ...prev].slice(0, 4))
      show(result)
    })
  }
  function extract() {
    if (!photo) return
    void job('正在本机识别主体', async (signal) => {
      const result = await extractSubject(photo.canvas, signal)
      signal.throwIfAborted()
      showOriginal(false)
      setSubject(result)
      seeMap(false)
      process('vision')
    })
  }
  function sampleAt(ev: MouseEvent<HTMLCanvasElement>) {
    if (!photo || !display || !picking || busy) return
    const rect = ev.currentTarget.getBoundingClientRect()
    const w = photo.canvas.width,
      h = photo.canvas.height
    const factor = Math.min(rect.width / w, rect.height / h)
    const padding = compare || !outline ? 0 : Math.max(2, Math.round(Math.min(w, h) * 0.024)) + 2
    const frac = padding ? Math.min(rect.width / (w + padding * 2), rect.height / (h + padding * 2)) : factor
    const x = (ev.clientX - rect.left - rect.width / 2) / frac + w / 2
    const y = (ev.clientY - rect.top - rect.height / 2) / frac + h / 2
    if (x < 0 || x >= w || y < 0 || y >= h) return
    place({ x, y })
    showOriginal(false)
  }
  function apply() {
    if (!canvas) return
    try {
      if (reroute && e.sheet !== sheet) throw new Error('画布已经更改，请重新检查联系线或关闭绕行。')
      applyArtwork(target, pngData(canvas), displayWidth, displayHeight, reroute ? routes : undefined)
      close()
      e.show(null)
      e.panel('info')
      e.notify(target.image ? '已替换图片，可撤销' : '已插入主题配图')
    } catch (err) {
      fail(errorMessage(err))
    }
  }
  function save() {
    if (!canvas) return
    void job('导出 PNG', async (signal) => {
      const file = await download(
        (target.title.slice(0, 80) || '主题') + '-配图.png',
        pngData(canvas),
        'image/png',
      )
      if (file && !signal.aborted) informed('已导出独立 PNG 图片')
    })
  }
  if (config)
    return (
      <ModelSetup
        close={() => {
          configure(false)
          modelChanged()
        }}
      />
    )
  const hint = hasServer(settings.engine) ? caption(settings.endpoint) : engines[settings.engine]
  return (
    <Dialog title="主题配图" className="art-dialog" width={942} close={close}>
      <div
        className="art-workspace"
        onDragOver={(ev) => {
          ev.preventDefault()
          ev.stopPropagation()
        }}
        onDrop={(ev) => {
          ev.preventDefault()
          ev.stopPropagation()
          const file = ev.dataTransfer.files?.[0]
          if (file && !busy) loadFile(file)
        }}
      >
        <section className="art-options">
          <div className="art-tabs">
            {tabs.map(([k, name]) => (
              <button
                key={k}
                data-art-tab={k}
                aria-pressed={tab === k}
                disabled={busy}
                onClick={() => {
                  select(k)
                  if (k === 'cutout') seeMap(false)
                  fail('')
                  informed('')
                  showOriginal(false)
                }}
              >
                {name}
              </button>
            ))}
          </div>
          <div className="art-controls" key={tab}>
            {tab === 'sticker' && (
              <>
                <h3>选择图案</h3>
                <div className="art-tiles">
                  {tiles.map((url, i) => (
                    <button key={i} title={stickers[i][0]} aria-pressed={i === motif} onClick={() => pick(i)}>
                      <img src={url} alt={stickers[i][0]} />
                    </button>
                  ))}
                </div>
                <h3>配色</h3>
                <div className="art-colors">
                  {stickerColors.map(([, color], i) => (
                    <button
                      key={i}
                      style={{ backgroundColor: color }}
                      aria-label={'配色 ' + (i + 1)}
                      aria-pressed={i === palette}
                      onClick={() => paint(i)}
                    >
                      {i === palette && <Check size={16} />}
                    </button>
                  ))}
                </div>
                <Toggle label="圆形底色" checked={disc} change={setDisc} />
                <small>内置贴纸根据标题关键词推荐，可完全离线使用。</small>
              </>
            )}
            {(tab === 'draw' || tab === 'service') && (
              <>
                <Row title="画面描述">
                  <button
                    className="text-btn"
                    disabled={busy}
                    onClick={() => {
                      recall(prompt)
                      write(target.title.slice(0, 1000))
                    }}
                  >
                    填入主题
                  </button>
                </Row>
                <textarea
                  data-art-prompt
                  aria-label="画面描述"
                  value={prompt}
                  disabled={busy}
                  rows={tab === 'draw' ? 5 : 3}
                  maxLength={5000}
                  placeholder="例：打开的一本蓝色书，书页上飘出一片小叶子"
                  onChange={(ev) => write(ev.target.value)}
                />
                <div className="art-actions">
                  <select
                    disabled={busy}
                    aria-label="插画风格"
                    value={style}
                    onChange={(ev) => setStyle(ev.target.value as ArtStyle)}
                  >
                    {artStyles.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                  <Button
                    icon={WandSparkles}
                    size={15}
                    data-describe
                    tip={hasModel ? '用对话模型生成提示词' : '连接对话模型'}
                    disabled={busy || !prompt.trim()}
                    onClick={() => (hasModel ? suggest() : configure(true))}
                  >
                    AI 写提示词
                  </Button>
                  {previous !== undefined && (
                    <Button
                      icon={RotateCcw}
                      size={15}
                      disabled={busy}
                      tip="还原上次描述"
                      onClick={() => {
                        write(previous)
                        recall(undefined)
                      }}
                    />
                  )}
                </div>
                <button className="art-model" disabled={busy} onClick={() => configure(true)} title="对话模型设置">
                  <Settings2 size={15} />
                  <span>{hasModel ? '对话模型 · ' + hint : '连接对话模型'}</span>
                </button>
                {tab === 'draw' ? (
                  <>
                    <small>由当前对话模型绘制静态矢量插画，再转成透明 PNG。仅发送上方描述与所选风格。</small>
                    <small>复杂画面和照片可切换到「图像服务」。</small>
                  </>
                ) : (
                  <>
                    <label>
                      图像服务地址
                      <input
                        data-art-url
                        type="url"
                        autoComplete="off"
                        value={server.endpoint}
                        disabled={busy}
                        onChange={(ev) => setServer({ ...server, endpoint: ev.target.value, key: '' })}
                      />
                    </label>
                    <div className="art-server">
                      <label>
                        图像模型
                        <input
                          data-art-model
                          value={server.model}
                          disabled={busy}
                          onChange={(ev) => setServer({ ...server, model: ev.target.value })}
                        />
                      </label>
                      <label>
                        密钥
                        <input
                          data-art-key
                          type="password"
                          autoComplete="off"
                          placeholder="仅本次运行"
                          value={server.key}
                          disabled={busy}
                          onChange={(ev) => setServer({ ...server, key: ev.target.value })}
                        />
                      </label>
                    </div>
                    <Toggle
                      label="请求透明底 PNG"
                      checked={transparent}
                      disabled={busy}
                      change={makeTransparent}
                    />
                    <small>
                      仅将上方描述{imageDestination(server.endpoint)}，生成 1 张图，服务商可能收费。风格用于 AI
                      写提示词。
                    </small>
                  </>
                )}
                <Button
                  className="primary wide"
                  data-art-generate
                  icon={Sparkles}
                  size={16}
                  disabled={busy || !prompt.trim()}
                  onClick={render}
                >
                  {tab === 'service' ? '发送描述并生成图片' : hasModel ? '生成插画' : '连接对话模型'}
                </Button>
              </>
            )}
            {tab === 'cutout' && (
              <>
                <h3>图片来源</h3>
                <div className="art-actions">
                  <Button
                    className="outline grow"
                    icon={ImagePlus}
                    size={15}
                    disabled={busy}
                    onClick={() => localFile.current?.click()}
                  >
                    选择图片
                  </Button>
                  {original && (
                    <Button className="outline grow" disabled={busy} data-load-original onClick={loadOriginal}>
                      主题附图
                    </Button>
                  )}
                  <input
                    type="file"
                    ref={localFile}
                    hidden
                    accept={visionTypes}
                    onChange={(ev) => {
                      const f = ev.target.files?.[0]
                      if (f) loadFile(f)
                      ev.target.value = ''
                    }}
                  />
                </div>
                <h3>去除背景</h3>
                {macApp && (
                  <Button
                    icon={Scan}
                    size={16}
                    className="outline wide"
                    data-extract
                    disabled={busy || !photo}
                    active={method === 'vision'}
                    onClick={extract}
                  >
                    智能提取主体
                  </Button>
                )}
                <Button
                  icon={Palette}
                  size={16}
                  data-pick
                  className="outline wide"
                  disabled={busy || !photo}
                  active={picking}
                  onClick={() => {
                    seeMap(false)
                    process('pick')
                    place(undefined)
                    fail('')
                    showOriginal(false)
                  }}
                >
                  背景取色
                </Button>
                {picking && (
                  <>
                    <Row title={'容差 ' + tolerance + '%'}>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        aria-label="取色容差"
                        value={tolerance}
                        onChange={(ev) => adjust(Number(ev.target.value))}
                      />
                    </Row>
                    <small>
                      已{sample ? '选中指定底色' : '自动从边缘取色'}
                      ，点击预览可选择另一处背景。提高容差可去除更多相似颜色。
                    </small>
                  </>
                )}
                <Button
                  className="outline"
                  icon={RotateCcw}
                  size={15}
                  disabled={busy || (!outline && method === 'none')}
                  onClick={clearEdits}
                >
                  恢复原图
                </Button>
                <small>图片处理在本机完成。可拖入本地图片，最长边保留至 1600 像素，动图仅读取第一帧。</small>
              </>
            )}
          </div>
        </section>
        <section className="art-result">
          <div className="art-top">
            <b>{photo?.name ?? '预览'}</b>
            <small>{canvas && canvas.width + ' × ' + canvas.height + ' px'}</small>
            {!!canvas && !large && (
              <Button
                icon={Network}
                data-art-map
                className="outline"
                size={14}
                disabled={busy}
                active={map}
                onClick={() => {
                  seeMap(!map)
                  showOriginal(false)
                }}
              >
                {map ? '查看图片' : '预览导图'}
              </Button>
            )}
            {photo && !map && (method !== 'none' || outline) && (
              <Button
                className="outline"
                icon={RotateCcw}
                size={14}
                active={compare}
                disabled={busy}
                onClick={() => showOriginal(!compare)}
              >
                {compare ? '查看效果' : '对照原图'}
              </Button>
            )}
          </div>
          <div className={'art-board' + (picking ? ' picking' : '')}>
            {illustrated ? (
              <Graph doc={illustrated} sid={sheet.id} />
            ) : display ? (
              <canvas ref={preview} aria-label="配图预览" onClick={sampleAt} />
            ) : (
              <span>选择或拖入一张图片</span>
            )}
            {busy && (
              <div className="art-wait">
                <LoaderCircle className="spin" size={23} />
                {status}…
                <Button icon={CircleStop} className="outline" onClick={stop}>
                  停止
                </Button>
              </div>
            )}
          </div>
          {recent.some((item) => item !== photo) && (
            <div className="art-recent">
              <small>本次生成</small>
              {recent.map((item, i) => (
                <button
                  key={i}
                  aria-pressed={item === photo}
                  aria-label={'查看第 ' + (i + 1) + ' 张配图'}
                  disabled={busy}
                  onClick={() => {
                    show(item)
                    if (tab === 'sticker') select('draw')
                  }}
                >
                  <canvas
                    width="88"
                    height="74"
                    ref={(el) => {
                      const ctx = el?.getContext('2d')
                      if (ctx) {
                        ctx.clearRect(0, 0, 88, 74)
                        ctx.drawImage(item.canvas, 7, 0, 74, 74)
                      }
                    }}
                  />
                </button>
              ))}
            </div>
          )}
          <div className="art-options-bottom">
            <Toggle label="贴纸白边" disabled={busy || !photo} checked={outline} change={border} />
            {!!target.image?.width && !!target.image?.height && (
              <Toggle label="保留原图尺寸" checked={keep} disabled={busy} change={keepSize} />
            )}
            {!keep && (
              <Row title={'宽度 ' + width}>
                <input
                  type="range"
                  aria-label="主题配图宽度"
                  value={width}
                  min={36}
                  max={480}
                  step={2}
                  onChange={(ev) => setWidth(Number(ev.target.value))}
                />
              </Row>
            )}
          </div>
          {!!routes?.size && (
            <div className="art-route">
              <Toggle
                label={'让 ' + routes.size + ' 条自动联系线绕开配图'}
                disabled={busy}
                checked={reroute}
                change={(value) => {
                  avoid(value)
                  showOriginal(false)
                  seeMap(true)
                }}
              />
              <small>原图的自动联系线可能穿过图片。开启后会写入弧度，手工调整过的线保持原样。</small>
            </div>
          )}
          <small className={error || processed?.error ? 'danger' : ''} role="status">
            {error ||
              processed?.error ||
              done ||
              (compare
                ? '正在查看来源图片，导出和插入将使用处理后的效果。'
                : canvas
                  ? '显示为 ' + displayWidth + ' × ' + displayHeight + '。确认后可一步撤销。'
                  : '从左侧选择图片来源。')}
          </small>
        </section>
      </div>
      <footer className="art-footer">
        <span title={target.title}>当前主题　{target.title || '未命名主题'}</span>
        <Button
          disabled={busy || !canvas}
          icon={Download}
          size={16}
          className="outline"
          data-save-art
          onClick={save}
        >
          另存为 PNG
        </Button>
        <Button
          disabled={busy || !canvas || e.get().readonly || compare}
          icon={Check}
          className="primary"
          data-apply-art
          onClick={apply}
        >
          {target.zt?.math ? '替换主题公式' : target.image ? '替换主题图片' : '插入主题'}
        </Button>
      </footer>
    </Dialog>
  )
}
