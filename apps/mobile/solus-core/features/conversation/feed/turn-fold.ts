const RICH_STRUCTURE = /(?:^#{1,6}\s+\S|^```|^\|.+\|\s*$)/m
const LIST_ITEM = /^\s*(?:[-*+]|\d+\.)\s+\S/gm
const HOUSEKEEPING_TOOL = /(?:^|[._:/-]|__)(?:watch_pull_request|link|unlink|background_wait|taskstop|device_close|browser_close|solus_session_organize)$/i
const INTERIM_NARRATION_START = /^(?:now )?(?:let me(?!\s+know\b)|i(?:['’]ll| will| am|['’]m) (?:now |going to )?(?:check|read|look|inspect|run|search|edit|update|fix|test|verify|start|open|create|write|build|investigate|fetch|pull|push|commit|wait|watch|review|compare|trace|find|grep|scan|query|continue|proceed|try|clean|kill|stop)|i(?:['’]m| am) (?:now |still |currently )?(?:checking|reading|looking|inspecting|running|searching|editing|updating|fixing|testing|verifying|starting|opening|creating|writing|building|investigating|fetching|pulling|pushing|committing|waiting|watching|reviewing|comparing|tracing|finding|grepping|scanning|querying|continuing|proceeding|trying|cleaning|killing|stopping))\b/i
const MAX_HOUSEKEEPING_TOOLS = 4
const MIN_ANSWER_LENGTH = 180
const THIN_REPLY_LENGTH = 260
const INTERIM_NARRATION_LENGTH = 320

export type TurnFoldStep =
  | { readonly kind: 'reply'; readonly id: string; readonly text: string }
  | { readonly kind: 'work'; readonly toolName?: string }

function isShortInterimNarration(text: string): boolean {
  return text.length < INTERIM_NARRATION_LENGTH
    && !text.includes('\n\n')
    && !RICH_STRUCTURE.test(text)
    && !text.match(LIST_ITEM)
    && INTERIM_NARRATION_START.test(text)
}

function isThinReply(text: string): boolean {
  return text.length <= THIN_REPLY_LENGTH && !RICH_STRUCTURE.test(text) && (text.match(LIST_ITEM)?.length ?? 0) < 2
}

export function retainedReplyId(steps: readonly TurnFoldStep[]): string | null {
  let terminalIndex = -1
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    if (steps[index]!.kind === 'reply') {
      terminalIndex = index
      break
    }
  }
  const terminal = steps[terminalIndex]
  if (terminal?.kind !== 'reply') return null
  const terminalText = terminal.text.trim()
  if (!isThinReply(terminalText)) return null
  let housekeepingTools = 0
  for (let index = terminalIndex - 1; index >= 0; index -= 1) {
    const step = steps[index]!
    if (step.kind === 'reply') {
      const text = step.text.trim()
      if (text.length < MIN_ANSWER_LENGTH) continue
      return text.length >= terminalText.length * 1.5 && !isShortInterimNarration(text) ? step.id : null
    }
    if (step.toolName === undefined || !HOUSEKEEPING_TOOL.test(step.toolName)) return null
    housekeepingTools += 1
    if (housekeepingTools > MAX_HOUSEKEEPING_TOOLS) return null
  }
  return null
}
