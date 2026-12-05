import type { PromptOptions } from '@solus/contracts/types'
import type { User } from '@solus/contracts/user'

export interface TurnText {
  shown: string
  files?: string
  context?: string
  references?: string
}

export interface TurnTextPeople {
  author?: User | null
  suggestedBy?: User
}

export function agentTextOf(text: TurnText, people: TurnTextPeople = {}): string {
  const attribution = people.suggestedBy
    ? `Message from guest ${people.suggestedBy.displayName}, sent by ${people.author?.displayName ?? 'the owner'}:\n\n`
    : ''
  return [text.files, text.context, `${attribution}${text.shown}`, text.references].filter((part) => part).join('\n\n')
}

export function attachedFileLines(paths: readonly string[]): string {
  return paths.map((path) => `[Attached file: ${path}]`).join('\n')
}

export function turnTextOf(options: Pick<PromptOptions, 'prompt' | 'displayPrompt' | 'queueAttachmentContext'>): TurnText | null {
  const { prompt, displayPrompt: shown } = options
  if (shown === undefined || prompt === shown) return { shown: prompt }
  const files = options.queueAttachmentContext ?? ''
  const hasFiles = !!files && prompt.startsWith(`${files}\n\n`)
  const rest = hasFiles ? prompt.slice(files.length + 2) : prompt
  for (let at = rest.indexOf(shown); at >= 0; at = rest.indexOf(shown, at + 1)) {
    const before = rest.slice(0, at)
    const after = rest.slice(at + shown.length)
    if ((before && !before.endsWith('\n\n')) || (after && !after.startsWith('\n\n'))) continue
    const text: TurnText = { shown }
    if (hasFiles) text.files = files
    if (before.length > 2) text.context = before.slice(0, -2)
    if (after.length > 2) text.references = after.slice(2)
    return text
  }
  return null
}
