import type { Context } from '../core/agent'
import type { Doc } from '../core/model'
import { type TaskEdit, nextTask } from '../core/taskEdit'
import { indexTree } from '../core/tree'
import type { Proposal } from './proposals'

const units = '零一二三四五六七八九'
function quantity(value: string) {
  if (/^\d+$/.test(value)) return Number(value)
  value = value.replaceAll('两', '二')
  if (value.length === 1 && units.includes(value)) return units.indexOf(value)
  const match = /^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/.exec(value)
  if (match) return (match[1] ? units.indexOf(match[1]) : 1) * 10 + units.indexOf(match[2])
  return 0
}
const movement =
  /(?:推迟|延后|后延|延迟|延期|顺延|后移|提前|前移)\s*(?:了|共)?\s*([0-9一二三四五六七八九十两]{1,4})\s*(?:个)?(?:自然)?(天|日|周|星期)/g

// Only the direct instruction is eligible for this check, never attachments,
// model prose or the workbook. A deterministic fallback is restricted to a
// single, unambiguous sentence and a task already proposed for that topic.
export function reviewTaskDates(
  proposal: Proposal,
  instruction: string,
  context: Context,
  book: Doc,
  update: boolean,
) {
  const edits = proposal.changes.filter((c) => c.op === 'task' && c.task && c.target)
  if (!edits.length) {
    if (update) proposal.warnings.unshift('没有可应用的任务更新。当前导图未改变。')
    return proposal
  }
  // The editable list is authoritative. A model's free text can describe
  // changes it did not return or edits the user later deselects.
  if (proposal.changes.length === edits.length)
    proposal.answer = '请核对下方任务和日期。只有勾选的字段和前置关系会在确认后写入。'
  const normalized = instruction.normalize('NFKC')
  const sentences = normalized.split(/[。；;！!\n]/).filter((s) => s.trim())
  const found = sentences.flatMap((s) => [...s.matchAll(movement)].map((m) => ({ s, m })))
  if (!found.length) return proposal
  const warn = () => {
    const label = '指令中的日期调整与建议不完全一致。请核对任务和天数，可在下方补充字段。'
    if (!proposal.warnings.includes(label)) proposal.warnings.unshift(label)
  }
  for (const { s, m } of found) {
    const offset = quantity(m[1]) * (/周|星期/.test(m[2]) ? 7 : 1) * (/提前|前移/.test(m[0]) ? -1 : 1)
    if (!offset || Math.abs(offset) > 3650) {
      warn()
      continue
    }
    const matches = context.refs.filter((r) => r.title.trim() && s.includes(r.title.normalize('NFKC')))
    const edit = matches.length === 1 ? edits.find((c) => c.target?.n === matches[0].n) : undefined
    if (!edit || !edit.target || !edit.task) {
      if (!edits.some((c) => c.task?.shiftDays === offset || c.task?.shiftDue === offset)) warn()
      continue
    }
    const ref = edit.target
    const prior = edit.task
    const prefix = s.slice(0, m.index)
    const dueOnly = /截止|到期|交付|结束|完工/.test(prefix) && !/整体|一并|起止|开始|开工|同时/.test(prefix)
    const key = dueOnly ? 'shiftDue' : 'shiftDays'
    if (prior[key] === offset) continue
    // Never change an explicit field in a model suggestion. Don't infer a
    // date from a question, an exception, a condition, or several subjects.
    if (
      !update ||
      found.length !== 1 ||
      prior.shiftDue ||
      prior.shiftDays ||
      prior.start ||
      prior.due ||
      /[?？]|不|取消|别|避免|除外|如果|假如|能否|考虑|是否|可能|或者|拟定|暂缓|建议|其他|其余|其它|所有|全部|剩下|只改|仅改|工作日/.test(
        s,
      ) ||
      !prefix.includes(ref.title.normalize('NFKC')) ||
      !(dueOnly || /整体|起止|排期|一并|同时|开始.*(?:截止|结束)/.test(prefix))
    ) {
      warn()
      continue
    }
    const sheet = book.sheets.find((row) => row.id === ref.sid)
    const node = sheet && indexTree(sheet.rootTopic).get(ref.tid)?.node
    if (!node) {
      warn()
      continue
    }
    const proposed: TaskEdit = { ...prior, [key]: offset }
    try {
      nextTask(node, proposed)
      edit.task = proposed
      proposal.warnings.unshift(
        '模型遗漏了日期。本机按指令为「' +
          ref.title.slice(0, 40) +
          '」补充了' +
          (dueOnly ? '截止日' : '起止日期') +
          '调整，请核对。',
      )
    } catch {
      warn()
    }
  }
  return proposal
}
