import type { SessionSuggestion } from '@solus/contracts/session-suggestions'

const OWN_DECIDED_SHOWN = 3

export interface SuggestionRow {
  suggestion: SessionSuggestion
  canDecide: boolean
  canWithdraw: boolean
  caption: string
  isOwnPending: boolean
}

export function suggestionRows(suggestions: readonly SessionSuggestion[], mayPrompt: boolean): SuggestionRow[] {
  const waiting = suggestions.filter((suggestion) => suggestion.state === 'waiting')
  const ownDecided = suggestions
    .filter((suggestion) => (suggestion.state === 'dismissed' || suggestion.state === 'withdrawn') && suggestion.isMine)
    .slice(-OWN_DECIDED_SHOWN)
  return [...ownDecided, ...waiting].map((suggestion) => ({
    suggestion,
    canDecide: mayPrompt && suggestion.state === 'waiting',
    canWithdraw: suggestion.isMine && suggestion.state === 'waiting',
    caption: captionOf(suggestion, mayPrompt),
    isOwnPending: suggestion.isMine && !mayPrompt,
  }))
}

function captionOf(suggestion: SessionSuggestion, mayPrompt: boolean): string {
  switch (suggestion.state) {
    case 'waiting': return suggestion.isMine && !mayPrompt ? 'Waiting to be sent' : suggestion.authorName
    case 'sent': return 'Sent'
    case 'dismissed': return 'Not sent'
    case 'withdrawn': return 'Withdrawn'
  }
}
