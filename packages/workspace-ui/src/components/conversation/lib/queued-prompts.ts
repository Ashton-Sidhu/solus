import type { OutboundPrompt, Session } from '@solus/contracts/types'
import { modelName, providerMark, providerName, type ProviderMarkId } from '../../insights/lib/provider'

/** A held run needs a decision until the host confirms a queued retry. */
export function needsRateLimitDecision(session: Pick<Session, 'status' | 'rateLimitInfo' | 'outboundPrompts'> | undefined): boolean {
  return session?.status === 'rate_limited'
    && session.rateLimitInfo != null
    && !session.outboundPrompts.some((prompt) => prompt.state === 'queued' && prompt.reason === 'rate_limit')
}

/** Fixed-width clock face. The countdown is set in type, not drawn, so it needs
 *  a stable glyph count rather than a prose duration. */
export function formatClock(seconds: number): string {
  if (seconds <= 0) return '00:00'
  const totalHours = Math.floor(seconds / 3600)
  const days = Math.floor(totalHours / 24)
  const h = totalHours % 24
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  if (days > 0) return `${days}d ${pad(h)}:${pad(m)}:${pad(s)}`
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

/** How long a released prompt sat in the queue. Coarse on purpose — the caption
 *  is a fact about the past, not something to count against. */
export function formatWaited(ms: number): string {
  const mins = Math.max(0, Math.round(ms / 60_000))
  if (mins < 1) return '<1m'
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m > 0 ? `${h}h ${m}m` : `${h}h`
}

const NUMBER_WORDS = {
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6',
  seven: '7', eight: '8', nine: '9', ten: '10', twelve: '12',
} satisfies Record<string, string>

/** Providers name their windows however they like — `five_hour`, `Codex 5h`,
 *  `seven_day`. Reduce them to the duration a person would say out loud, and to
 *  nothing at all when there is no window in there to find: a blank is better
 *  than printing a provider's internal key at someone. */
export function formatLimitWindow(rateLimitType?: string): string {
  const raw = rateLimitType?.toLowerCase().replace(/[_-]+/g, ' ').trim()
  if (!raw) return ''

  const digits = raw.match(/(\d+)\s*(w|wk|wks|week|weeks|h|hr|hrs|hour|hours|d|day|days|m|min|mins|minute|minutes)\b/)
  if (digits) return windowLabel(Number(digits[1]), digits[2][0])

  const words = raw.match(/\b([a-z]+)\s+(week|weeks|hour|hours|day|days|minute|minutes)\b/)
  const spelled = words && NUMBER_WORDS[words[1]]
  if (spelled) return windowLabel(Number(spelled), words[2][0])

  // A window named only in words ("weekly", "week") still has one duration.
  return raw.includes('week') ? 'weekly' : ''
}

/** "weekly" reads better than "1w"; every other count keeps its number. */
function windowLabel(count: number, unit: string): string {
  if (unit === 'w') return count === 1 ? 'weekly' : `${count}w`
  return `${count}${unit === 'h' ? 'h' : unit === 'd' ? 'd' : 'm'}`
}

export interface QueuedCaption {
  /** "2 queued" / "1 still queued" / "Steering" — the lead. */
  label: string
  /** What decides when it goes out: the reset the clock counts to, or the end
   *  of this turn. */
  detail: string
  /** Live countdown, empty unless a limit is still holding the queue. */
  clock: string
  canSendNow: boolean
}

export interface QueuedCaptionInput {
  isRateLimited: boolean
  /** Epoch seconds. Null when the usage store has no reset for the window that
   *  stopped the run — nothing will release the queue on its own. */
  resetsAt?: number | null
  /** The provider's raw name for the window that ran out ("Codex 5h",
   *  "five_hour"). Reduced by `formatLimitWindow` and named in the caption, so
   *  the wait reads as a known quantity rather than an unexplained pause. */
  rateLimitType?: string
  /** Epoch ms. */
  now: number
}

/** One caption for the whole queue. The bubbles carry order and content; this
 *  line carries count, cause and the single escape — stated once, at the end. */
export function queuedCaption(
  prompts: OutboundPrompt[],
  { isRateLimited, resetsAt, rateLimitType, now }: QueuedCaptionInput,
): QueuedCaption | null {
  if (prompts.length === 0) return null
  if (prompts.some((prompt) => prompt.held)) return { label: `${prompts.length} queued`, detail: 'held — resume to continue', clock: '', canSendNow: false }

  // A lone in-flight steer is not a queue — it is one message being delivered.
  if (prompts.length === 1 && prompts[0].state === 'steering') {
    return { label: 'Steering', detail: '', clock: '', canSendNow: false }
  }
  if (prompts.length === 1 && prompts[0].state === 'failed') {
    return { label: 'Failed to send', detail: '', clock: '', canSendNow: false }
  }

  const label = `${prompts.length} queued`
  const heldByLimit = prompts.some((prompt) => prompt.reason === 'rate_limit')

  if (isRateLimited && heldByLimit && resetsAt) {
    const secondsLeft = Math.max(0, Math.ceil(resetsAt - now / 1000))
    const window = formatLimitWindow(rateLimitType)
    return {
      label,
      detail: `${window ? `${window} ` : ''}limit resets in`,
      clock: formatClock(secondsLeft),
      canSendNow: true,
    }
  }

  // Still limited, but no window reset is known, so there is no moment to count
  // to and nothing will release the queue on a timer. Say what is true and keep
  // the escape, which is now the only way these go out.
  if (isRateLimited && heldByLimit) {
    const window = formatLimitWindow(rateLimitType)
    return {
      label,
      detail: `${window ? `${window} ` : ''}rate limit active — reset time unknown`,
      clock: '',
      canSendNow: true,
    }
  }

  // The limit lifted and the queue is draining one prompt per turn. There is no
  // longer a time to count to, so the caption states the condition instead —
  // and says "still" because these are the ones the release did not reach.
  if (heldByLimit) {
    return { label: `${prompts.length} still queued`, detail: 'runs when this turn ends', clock: '', canSendNow: false }
  }

  return { label, detail: 'runs when this turn ends', clock: '', canSendNow: false }
}

/** Epoch seconds → "3:10 AM". */
export function formatReleaseTime(resetsAt: number): string {
  return new Date(resetsAt * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

/** The backend and model a queued entry runs with, named as the model picker
 *  names them: `Opus 5.5`, not `claude-opus-5-5[1m]`. Null when the entry
 *  names neither. */
export function queuedEntryModel(
  prompt: Pick<OutboundPrompt, 'provider' | 'modelConfig'>,
): { mark: ProviderMarkId; label: string } | null {
  const label = modelName(prompt.provider, prompt.modelConfig?.modelId) ?? providerName(prompt.provider)
  return label ? { mark: providerMark(prompt.provider), label } : null
}

/** Whether a held prompt offers Edit. A guest's suggestion keeps the guest's
 *  words, so it can be removed but not rewritten; the host refuses the edit too
 *  (docs/plans/turn-request.md §4). */
export function canEditQueuedPrompt(prompt: Pick<OutboundPrompt, 'suggestedBy'>): boolean {
  return !prompt.suggestedBy
}
