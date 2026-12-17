// Executed by CHECK_APP only, on disposable documents. Uses the same buttons as a user.
const f = (s) => document.querySelector(s),
  wait = (ms) => new Promise((r) => setTimeout(r, ms))
const click = async (s) => {
  const b = f(s)
  if (!b || b.disabled) throw Error('unavailable ' + s)
  b.click()
  await wait(120)
}
const pick = (k) => click('[data-art-tab="' + k + '"]')
const fill = (s, v) => {
  const el = f(s)
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, v)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
const complete = async () => {
  for (let i = 0; i < 2500; i++) {
    if (!f('.art-wait')) return f('.art-result .danger')?.textContent || ''
    await wait(100)
  }
  return 'art generation timed out'
}
const canvas = () => f('.art-board canvas')
try {
  if (step === 'enter') {
    for (let i = 0; i < 80 && !f('.ai-studio .ai-config:not(:disabled)'); i++) await wait(100)
    if (
      live &&
      (!f('.ai-studio .ai-config')?.textContent.includes('LM Studio') ||
        !f('.ai-run small')?.textContent.includes('127.0.0.1:1234'))
    )
      return 'unexpected provider'
    if (f('.toast button')) await click('.toast button')
    await click('[data-ai-art]')
    await click('.art-tiles button[title="阅读"]')
    if (!canvas() || canvas().width !== 768) return 'sticker failed to render'
    return 'ok'
  }
  if (step === 'generate') {
    if (port) {
      await pick('service')
      fill('[data-art-prompt]', '测试配图')
      fill('[data-art-url]', 'http://127.0.0.1:' + port)
      await wait(90)
      fill('[data-art-model]', 'test-image')
      await wait(90)
      if (f('[data-art-key]').value || !f('.art-controls small').textContent.includes('127.0.0.1:' + port))
        return 'image destination mismatch'
      await click('[data-art-generate]')
      const err = await complete()
      if (err || !f('.art-top').textContent.includes('图像服务生成')) return err || 'image API failed'
      if (!live) await pick('sticker')
    }
    if (live) {
      await pick('draw')
      fill(
        '[data-art-prompt]',
        '简洁的蓝色打开的书本图案，一条黄色书签。留透明底。最多使用八个形状，无需其他细节。',
      )
      await wait(130)
      if (!f('.art-model').textContent.includes('127.0.0.1:1234')) return 'unexpected illustration model'
      await click('[data-art-generate]')
      const err = await complete()
      if (err || !f('.art-top').textContent.includes('AI 矢量插画')) return err || 'illustration missing'
    }
    await click('[data-save-art]')
    const failure = await complete()
    if (failure) return failure
    return 'ok'
  }
  if (step === 'apply') {
    const count = document.querySelectorAll('main [data-act=image]').length
    await click('[data-apply-art]')
    if (f('.art-dialog')) return f('.art-result').textContent
    if (document.querySelectorAll('main [data-act=image]').length !== count + 1) return 'not inserted'
    document.activeElement?.blur()
    return 'ok'
  }
  if (step === 'cutout') {
    await click('[data-cutout]')
    const error = await complete()
    if (error) return error
    const pic = canvas()
    if (!pic || !f('.art-top').textContent.includes('主题原图')) return 'original missing'
    // A synthetic picture with a dark contour, white inside and white outside.
    const input = document.createElement('canvas')
    input.width = input.height = 640
    const ctx = input.getContext('2d')
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, 640, 640)
    ctx.fillStyle = '#293e8b'
    ctx.beginPath()
    ctx.roundRect(126, 121, 388, 398, 72)
    ctx.fill()
    ctx.fillStyle = 'white'
    ctx.beginPath()
    ctx.arc(320, 320, 138, 0, 2 * Math.PI)
    ctx.fill()
    ctx.fillStyle = '#ee8f44'
    ctx.beginPath()
    ctx.arc(365, 278, 45, 0, 2 * Math.PI)
    ctx.fill()
    const blob = await new Promise((res) => input.toBlob(res))
    const file = new File([blob], 'sample.png', { type: 'image/png' })
    const dt = new DataTransfer()
    dt.items.add(file)
    const el = f('.art-options input[type=file]')
    el.files = dt.files
    el.dispatchEvent(new Event('change', { bubbles: true }))
    await wait(140)
    await click('[data-extract]')
    const result = await complete()
    if (result && !/取色|主体/.test(result)) return 'Unexpected Vision error ' + result
    const vision = !result && f('[data-extract]').getAttribute('aria-pressed') === 'true'
    await click('[data-pick]')
    const c = canvas()
    const alpha = (x, y) => c.getContext('2d').getImageData(x, y, 1, 1).data[3]
    if (alpha(5, 5) > 0 || alpha(c.width / 2, c.height / 2) !== 255) return 'incorrect background removal'
    return vision ? 'vision' : 'manual'
  }
  if (step === 'replace') {
    await click('[data-apply-art]')
    if (f('.art-dialog') || !f('[data-cutout]')) return 'replace failed'
    document.activeElement?.blur()
    return 'ok'
  }
  return 'unknown phase'
} catch (err) {
  return String(err)
}
