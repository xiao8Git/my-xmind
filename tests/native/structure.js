// Local disposable workbook in CHECK_APP only.
const f = (s) => document.querySelector(s),
  wait = (ms) => new Promise((r) => setTimeout(r, ms))
const click = async (s) => {
  const el = typeof s === 'string' ? f(s) : s
  if (!el || el.disabled) throw Error('missing button ' + s)
  el.click()
  await wait(100)
}
const select = (s, key) => {
  const el = f(s)
  el.value = key
  el.dispatchEvent(new Event('change', { bubbles: true }))
}
const count = () => document.querySelectorAll('main .map-topic').length
try {
  if (step === 'enter') {
    for (let n = 0; n < 100 && !f('.ai-studio .ai-config:not(:disabled)'); n++) await wait(90)
    if (!f('.ai-config').textContent.includes('离线整理')) {
      await click('.ai-config')
      select('select[aria-label="处理方式"]', 'local')
      await wait(100)
      await click('.model-dialog button[type=submit]')
    }
    await click('.ai-workspace nav [data-mode=merge]')
    if (f('.toast button')) await click('.toast button')
    if (!f('.ai-config').textContent.includes('离线整理')) return 'unexpected provider'
    await click('.ai-run button.primary')
    const list = f('[aria-label="保留的主题"]')
    if (!list || list.options.length !== 3 || !list.textContent.includes('现场投票'))
      return 'invalid primary chooser'
    select('[aria-label="保留的主题"]', list.options[1].value)
    await wait(100)
    if (
      document.querySelectorAll('.ai-merge-summary').length !== 5 ||
      !f('.ai-merge-summary').textContent.includes('现场投票')
    )
      return 'invalid description'
    if (count() !== 14) return 'changed too early ' + count()
  } else if (step === 'map') {
    await click(
      Array.from(document.querySelectorAll('.ai-tabs button')).find((b) => b.textContent.includes('导图')),
    )
    if (!f('.ai-stage svg') || !f('.ai-view-page') || !f('.ai-zoom').textContent.includes('11 个'))
      return 'no preview'
  } else if (step === 'apply') {
    await click('.ai-apply .primary')
    document.activeElement?.blur()
    if (count() !== 11 || f('.ai-studio')) return 'merge not applied'
  } else if (step === 'undo') {
    if (count() !== 14) return 'undo missing'
  } else if (step === 'captions') {
    f('.toast button')?.click()
    await click('[data-clip-menu]')
    const fill = (selector, text) => {
      const el = f(selector)
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, text)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
    fill('[data-clip-url]', 'https://youtu.be/AbCd1234_Xy')
    fill(
      '[data-clip-text]',
      '00:00 种植薄荷\n00:08 选择排水好的花盆\n00:20 保留土壤空隙\n02:14 日常养护\n02:19 检查湿度\n02:35 适量浇水\n04:31 收获薄荷\n04:34 从顶端修剪',
    )
    fill('[aria-label="视频导图标题"]', '阳台种植课')
    select('[aria-label="分段间隔"]', '120')
    await wait(125)
    if (f('.clip-url')?.textContent.includes('private')) return 'unfiltered URL'
  } else if (step === 'chapters') {
    await click('[data-clip-local]')
    await wait(170)
    if (!f('.ai-stage svg')?.textContent.includes('02:14') || !f('.ai-task-switch input')?.checked)
      return 'invalid chapter links'
    await click('.ai-sheet-options input')
  } else if (step === 'append') {
    await click('.ai-apply .primary')
    document.activeElement?.blur()
  } else if (step === 'checkVideo') {
    const tabs = [...document.querySelectorAll('.sheet-tab > button:first-child')]
    if (tabs.length !== 4 || !tabs[3].textContent.includes('阳台种植课')) return 'missing video tab'
    await click(tabs[3])
    if (count() !== 9 || !f('main .map-topic')?.closest('svg').textContent.includes('04:31'))
      return 'missing chapters ' + count()
  } else if (step === 'saved') {
    const tabs = [...document.querySelectorAll('.sheet-tab > button:first-child')]
    if (tabs.length !== 3 || count() !== 14 || !tabs[2].textContent.includes('已整理'))
      return 'original sheet not preserved'
    await click(tabs[2])
    if (count() !== 11 || !f('main .map-topic').closest('svg').textContent.includes('统计票数'))
      return 'bad reopened map ' + count()
  }
  return 'ok'
} catch (e) {
  return String(e)
}
