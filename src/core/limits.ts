import type { Sheet, Topic } from './model'
import { visit } from './tree'

export const MAX_TOPICS = 30000
export const MAX_DEPTH = 256
export const MAX_SHEETS = 512
export const MAX_TITLE = 200000

// Enforce the same limits on edits as on opening a file. A locally generated
// workbook must still be readable on the next launch. Immer freezes snapshots,
// so unchanged canvases can share their previous check.
const counts = new WeakMap<Topic, number>()
export function checkBook(sheets: Sheet[]) {
  if (!sheets.length || sheets.length > MAX_SHEETS) throw new Error('每份导图需要 1 至 512 张画布。')
  let total = 0
  for (const { rootTopic: root } of sheets) {
    const cached = counts.get(root)
    if (cached !== undefined) total += cached
    else {
      const initial = total
      visit(root, ({ node, depth }) => {
        if (++total > MAX_TOPICS || depth > MAX_DEPTH) throw new Error('导图超过 3 万个主题或 256 层，请先拆分。')
        if (node.title.length > MAX_TITLE) throw new Error('单个主题的文本过长，请将正文移入备注。')
      })
      if (Object.isFrozen(root)) counts.set(root, total - initial)
    }
    if (total > MAX_TOPICS) throw new Error('导图超过 3 万个主题，请先拆分。')
  }
}
