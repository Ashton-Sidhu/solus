import { parseCodexFeedbackCommand } from './threadFeedback'
import { parseSideChatCommand, isClearComposerCommand } from '../../shared/composerTrigger'
import { isUsageLimitsCommand } from '../../shared/usageLimits'

export type ComposerDispatchMode = 'auto' | 'queue' | 'steer' | 'restart'

export type ActiveTurnComposerAction = Exclude<ComposerDispatchMode, 'auto'>

export function resolveComposerDispatchMode(input: {
  readonly running: boolean
  readonly alternateModifier: boolean
  readonly activeTurnDefault?: ActiveTurnComposerAction
  readonly canSteer?: boolean
}): ComposerDispatchMode {
  if (!input.running) return 'auto'
  if (input.canSteer === false) return 'queue'
  const defaultAction = input.activeTurnDefault ?? 'steer'
  if (input.alternateModifier) return defaultAction === 'queue' ? 'steer' : 'queue'
  return defaultAction
}

export function alternateComposerDispatchAction(
  activeTurnDefault?: ActiveTurnComposerAction,
): ActiveTurnComposerAction {
  return resolveComposerDispatchMode({
    running: true,
    alternateModifier: true,
    ...(activeTurnDefault === undefined ? {} : { activeTurnDefault }),
  }) as ActiveTurnComposerAction
}

export function composerRunsDraftLocally(input: {
  readonly text: string
  readonly holdsOnlyText: boolean
  readonly sideChat: boolean
  readonly usageLimits: boolean
  readonly codexFeedback: boolean
  readonly freshSession: boolean
}): boolean {
  if (input.sideChat && parseSideChatCommand(input.text) !== null) return true
  if (!input.holdsOnlyText) return false
  return (
    (input.usageLimits && isUsageLimitsCommand(input.text)) ||
    (input.codexFeedback && parseCodexFeedbackCommand(input.text) !== null) ||
    (input.freshSession && isClearComposerCommand(input.text))
  )
}
