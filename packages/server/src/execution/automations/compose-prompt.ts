import { loadWork } from '../../data/works/works'
import { ANY_ORGANIZATION } from '../../admission/principal'
import type { AutomationAction } from '@solus/contracts/types'




export async function composeAutomationPrompt(action: AutomationAction): Promise<string> {
  const blocks: string[] = []

  for (const ref of action.planRefs ?? []) {
    if (ref.filePath) {
      blocks.push(`[Referenced Plan: ${ref.title}]\nFile path: ${ref.filePath}`)
    } else {
      blocks.push(`[Referenced Plan: ${ref.title}]\n${ref.content || '(Plan content unavailable)'}`)
    }
  }

  for (const ref of action.workRefs ?? []) {
    const work = await loadWork(ANY_ORGANIZATION, ref.workId).catch(() => null)
    const parts = [`[Referenced Work: ${ref.title}]`, `Type: ${work?.type ?? ref.type}`]
    if (work) parts.push(`Work id: ${work.id} (read it with read_work)`)
    else parts.push('(Work unavailable — it may have been deleted)')
    blocks.push(parts.join('\n'))
  }

  if (blocks.length === 0) return action.prompt
  const context = blocks.join('\n\n')
  return action.prompt ? `${action.prompt}\n\n${context}` : context
}
