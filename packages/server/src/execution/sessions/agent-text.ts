import type { PromptOptions } from '@solus/contracts/types'
import type { User } from '@solus/contracts/user'

/**
 * The agent text of a turn (docs/plans/turn-request.md decision 4): the words
 * the provider receives. People read the shown text; the agent text is built
 * from it here, and nothing else builds or parses it.
 *
 * A composer writes blocks joined by a blank line: the lines that name the
 * attached files, the words, and the blocks of referenced plans, works,
 * sessions, and hosts. A sent suggestion adds the line that names its guest
 * and its sender before the words, so the agent knows a guest wrote them and a
 * guest's `/logout` stays text.
 */
export interface TurnText {
  /** The words people read. */
  shown: string
  /** The composer's lines before the words that name the attached files. */
  files?: string
  /** Other blocks between the files and the words. */
  context?: string
  /** The composer's blocks after the words. */
  references?: string
}

/** Who a turn's words belong to, as the agent reads them. */
export interface TurnTextPeople {
  /** Who asked for the turn: the sender of a suggestion. */
  author?: User | null
  /** Whose words they are, when not the author's. */
  suggestedBy?: User
}

/** The agent text of a turn. */
export function agentTextOf(text: TurnText, people: TurnTextPeople = {}): string {
  const attribution = people.suggestedBy
    ? `Message from guest ${people.suggestedBy.displayName}, sent by ${people.author?.displayName ?? 'the owner'}:\n\n`
    : ''
  return [text.files, text.context, `${attribution}${text.shown}`, text.references].filter((part) => part).join('\n\n')
}

/** The lines that name files a host stores, as the composer writes them. */
export function attachedFileLines(paths: readonly string[]): string {
  return paths.map((path) => `[Attached file: ${path}]`).join('\n')
}

/**
 * The parts of a prompt a client composed: its files block
 * (`queueAttachmentContext`), then its words (`displayPrompt`) as the first
 * whole blocks that hold them, with the blocks before and after. A prompt with
 * no separate shown words is its words alone. Null when the words are not whole
 * blocks of the prompt: its parts are not known, so it cannot be built again.
 *
 * This reads the text apart because clients send the agent text whole. When the
 * clients send the parts instead, it remains only for older clients
 * (docs/plans/turn-request.md §8).
 */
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
