const f = (s) => document.querySelector(s),
  wait = (ms) => new Promise((done) => setTimeout(done, ms))
const click = async (selector) => {
  const button = f(selector)
  if (!button || button.disabled) throw Error('Unavailable: ' + selector)
  button.click()
  await wait(120)
}
const fill = async (name, v) => {
  const el = f('.video-dialog [aria-label="' + name + '"]')
  if (!el) throw Error('Missing: ' + name)
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, v)
  el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  await wait(80)
}
try {
  if (step === 'open') {
    await wait(200)
    await click(script ? '[data-script-video]' : '[data-pitch-video]')
    if (f('.video-dialog [aria-label="配音内容"]')?.value !== 'silent') return 'voice should be opt-in'
    await fill('视频清晰度', script ? '1280' : '1920')
    await fill('配音内容', script ? 'notes' : 'points')
    if (!script) {
      await fill('画面风格', 'dark')
      await fill('翻页效果', 'wipe')
      await fill('每页时长', '3')
      await fill('本页旁白', '春季读书会。这次由大家投票，选出本月最想分享的一本书。')
    } else if (!f('[aria-label="本页旁白"]').value.trim()) return 'speaker notes missing'
    if (!f('.video-stage canvas')?.width || f('.video-stage [role=alert]')) return f('.video-stage').textContent
    await click('[aria-label="预览下一页"]')
    await click('[aria-label="预览上一页"]')
    if (f('.toast button')) await click('.toast button')
    return 'ok'
  }
  if (step === 'render') {
    if (!script) {
      await click('[data-video-save]')
      await click('[data-video-stop]')
      if (!f('[data-video-save]')) return 'cancellation failed'
    }
    await click('[data-video-save]')
    for (let i = 0; i < 900; i++) {
      await wait(100)
      const error = f('.video-dialog [role=alert]')
      if (error) return error.textContent
      if (!f('[data-video-srt]')) continue
      await click('[data-video-srt]')
      if (f('.video-dialog [role=alert]')) return f('.video-dialog [role=alert]').textContent
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      await wait(150)
      if (f('.video-dialog') || !f(script ? '.ai-studio' : '.pitch')) return 'close of only video dialog failed'
      if (!script) await click('[aria-label="结束演示"]')
      return 'ok'
    }
    return 'video timeout'
  }
  if (step === 'export') {
    await wait(180)
    await click('[data-export-video]')
    if (!f('.video-dialog')) return 'missing video dialog'
    await click('.video-dialog header button')
    await click('.export-dialog header button')
    return 'ok'
  }
  return 'unknown step'
} catch (err) {
  return String(err)
}
