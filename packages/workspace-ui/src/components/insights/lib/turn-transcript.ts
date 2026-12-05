import type { MetricsSpan } from '@solus/contracts/observability-types'
import { formatTokens } from './format'
import { asStringOrNull } from './result-columns'
import { providerMark, providerName, type ProviderMarkId } from './provider'


export type TranscriptRole = 'prompt' | 'response' | 'system'

export type TranscriptMark = 'user' | ProviderMarkId

export interface TranscriptPane {
  role: TranscriptRole
  label: string
  mark: TranscriptMark
  copyTitle: string
  text: string
  meta: string | null
  emptyNote: string
  truncated: boolean
  chars: number | null
}

function paneText(value: string | undefined): string {
  return asStringOrNull(value) ?? ''
}

export function turnTranscript(root: MetricsSpan | null): TranscriptPane[] {
  const answeredBy = providerName(root?.provider) ?? 'Agent'
  const inputTokens = root?.attrs.inputTokens ?? null
  const outputTokens = root?.attrs.outputTokens ?? null
  const systemChars = root?.attrs.systemPromptChars ?? null

  return [
    {
      role: 'prompt',
      label: 'User',
      mark: 'user',
      copyTitle: 'Copy the prompt',
      text: paneText(root?.attrs.prompt),
      meta: inputTokens == null ? null : `${formatTokens(inputTokens)} in`,
      emptyNote: 'This turn recorded no prompt text.',
      truncated: root?.attrs.promptTruncated === true,
      chars: root?.attrs.promptChars ?? null,
    },
    {
      role: 'response',
      label: answeredBy,
      mark: providerMark(root?.provider),
      copyTitle: 'Copy the response',
      text: paneText(root?.attrs.response),
      meta: outputTokens == null ? null : `${formatTokens(outputTokens)} out`,
      emptyNote:
        'No answer text was recorded for this turn. Turns captured before responses were instrumented have none, and a turn that never reached the provider has none to record.',
      truncated: root?.attrs.responseTruncated === true,
      chars: root?.attrs.responseChars ?? null,
    },
    {
      role: 'system',
      label: 'System prompt',
      mark: null,
      copyTitle: 'Copy the system prompt',
      text: paneText(root?.attrs.systemPrompt),
      meta: systemChars == null ? null : `${systemChars.toLocaleString()} characters`,
      emptyNote:
        'No system prompt was recorded for this turn. Turns captured before the instructions were instrumented have none.',
      truncated: root?.attrs.systemPromptTruncated === true,
      chars: systemChars,
    },
  ]
}

export function exchangeMeta(panes: TranscriptPane[]): string | null {
  const counts = panes
    .filter((pane) => pane.role !== 'system')
    .map((pane) => pane.meta)
    .filter((meta): meta is string => meta !== null)
  return counts.length > 0 ? counts.join(' · ') : null
}

export function transcriptAsText(panes: TranscriptPane[]): string {
  return panes
    .filter((pane) => pane.text)
    .map((pane) => `## ${pane.label}\n\n${pane.text}`)
    .join('\n\n')
}

export function transcriptIsEmpty(panes: TranscriptPane[]): boolean {
  return panes.every((pane) => !pane.text)
}
