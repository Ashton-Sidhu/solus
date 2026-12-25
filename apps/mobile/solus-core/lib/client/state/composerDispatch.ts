import { parseSideChatCommand } from '../../shared/composerTrigger'
import { isUsageLimitsCommand } from '../../shared/usageLimits'

export type ActiveTurnComposerAction = 'queue' | 'steer'

export function composerRunsDraftLocally(input: {
  readonly text: string
  readonly holdsOnlyText: boolean
  readonly sideChat: boolean
  readonly usageLimits: boolean
}): boolean {
  if (input.sideChat && parseSideChatCommand(input.text) !== null) return true
  if (!input.holdsOnlyText) return false
  return input.usageLimits && isUsageLimitsCommand(input.text)
}
