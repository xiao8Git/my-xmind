// Executed by the isolated CHECK_APP against a synthetic task workbook.
const f = (s) => document.querySelector(s)
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const click = async (s) => {
  const el = typeof s === 'string' ? f(s) : s
  if (!el || el.disabled) throw Error('missing ' + s)
  el.click()
  await wait(140)
}
const tab = async (name) =>
  click([...document.querySelectorAll('.view-tabs button')].find((b) => b.textContent.includes(name)))
const fill = (s, v) => {
  const el = f(s)
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, v)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
const percent = (label) =>
  [...document.querySelectorAll('.task-cell')].find((b) => b.textContent.includes(label))?.querySelector('span')
    ?.textContent
try {
  if (step === 'enter') {
    await tab('甘特图')
    if (percent('设计海报') !== '35%') return 'original progress'
    await click('[data-update-tasks]')
    for (let i = 0; i < 110 && !f('.ai-studio .ai-config:not(:disabled)'); i++) await wait(100)
    f('.toast button')?.click()
    if (live) {
      if (
        !f('.ai-config')?.textContent.includes('LM Studio') ||
        !f('.ai-run small')?.textContent.includes('127.0.0.1:1234')
      )
        return 'unexpected provider'
      if (f('.ai-sources pre').textContent.includes('小王') || f('.ai-sources pre').textContent.includes('仅本机'))
        return 'details included'
      fill(
        '[aria-label="助手输入"]',
        '把设计海报的负责人改为小夏，原定的开始日期和截止日期整体推迟 2 天。把预订教室标记为已完成。只修改这两个现有任务，不调整其它字段。',
      )
    } else if (!f('.ai-batch')) {
      await click('[aria-label="更新方式"] button:last-child')
    }
    await wait(150)
    await click('.ai-run .primary')
    for (let i = 0; i < 2250; i++) {
      if (f('.ai-result') || f('.ai-studio [role=alert]')) break
      await wait(100)
    }
    const warning = f('.ai-studio [role=alert]')
    if (warning) return warning.textContent
    if (!f('.ai-task-update') || percent('设计海报') !== '35%') return 'no preview'
    if (live) {
      if (f('.ai-task-update input[aria-label="负责人"]')?.value !== '小夏') return 'wrong owner'
      if (!f('.ai-output-list').textContent.includes('2027-04-05')) return 'no date'
    } else {
      fill('.ai-task-update input[aria-label="整体平移"]', '4')
      const add = f('.ai-task-update .add-task-field')
      add.value = 'owner'
      add.dispatchEvent(new Event('change', { bubbles: true }))
      await wait(120)
      fill('.ai-task-update input[aria-label="负责人"]', '临时负责人')
      await click('.ai-task-update input[aria-label="采纳负责人"]')
      if (!f('.ai-task-update input[aria-label="负责人"]').disabled) return 'unable to omit owner'
      await click('[aria-label="采纳第 3 项"]')
    }
    await wait(140)
    if (!f('.ai-task-switch input:checked')) return 'gantt switch missing'
  } else if (step === 'apply') {
    if (live) fill('.ai-task-update input[aria-label="负责人"]', '小晴')
    await wait(130)
    await click('.ai-apply .primary')
    document.activeElement?.blur()
    if (f('.ai-studio') || !f('.gantt')) return 'not applied'
  } else if (step === 'reopen') {
    await tab('甘特图')
    if (percent('设计海报') !== '35%' || percent('预订教室') !== (live ? '100%' : '50%'))
      return 'bad progress after reopen'
    await tab('看板')
    if (!f('.task-card') || !f('.tasks').textContent.includes(live ? '小晴' : '小王')) return 'owner not updated'
  } else if (step === 'agent') {
    await click('.logo')
    await click(
      [...document.querySelectorAll('[role=menuitem]')].find((b) => b.textContent.includes('连接外部 AI 工具')),
    )
    await click('[data-agent-folder]')
    const config = () => f('.agent-config textarea').value
    const read = JSON.parse(config()).mcpServers.zhitu
    if (
      !read.command.endsWith('/Contents/Helpers/zhitu-agent') ||
      read.args[0] !== 'mcp' ||
      read.args[1] !== '--folder' ||
      !read.args[2].includes("AI 项目's 测试") ||
      read.args[3] !== '--read-only'
    )
      return 'unexpected read command'
    await click('.agent-config .switch-row')
    if (JSON.parse(config()).mcpServers.zhitu.args.length !== 3) return 'could not enable copy'
    await click('.agent-config .agent-formats button:nth-child(2)')
    if (!config().startsWith('[mcp_servers.zhitu]') || config().includes('--read-only')) return 'toml'
    await click('.agent-config .agent-formats button:nth-child(3)')
    if (!config().endsWith('--read-only') || !config().includes("'\\''")) return 'quoting'
    await click('.agent-config .agent-formats button:first-child')
    await click('[data-agent-folder]')
    if (!config().includes('--read-only')) return 'reset read-only for each folder'
  } else if (step === 'agentClose') {
    await click('.agent-config header button')
    await click('.logo')
    await click([...document.querySelectorAll('[role=menuitem]')].find((b) => b.textContent.includes('AI 设置')))
    for (let i = 0; i < 100 && !f('[data-agent-setup]:not(:disabled)'); i++) await wait(100)
    const selected = f('.model-dialog select').value
    if (f('.model-dialog [role=switch]')) await click('.model-dialog [role=switch]')
    await click('[data-agent-setup]')
    await click('.agent-config footer .outline')
    if (f('.model-dialog select')?.value !== selected) return 'unsaved model'
    await click('.model-dialog header button')
  }
  return 'ok'
} catch (err) {
  return String(err)
}
