import type { OutboundPrompt, Session } from '@solus/contracts/types'
import { modelName, providerMark, providerName, type ProviderMarkId } from '../../insights/lib/provider'

export function needsRateLimitDecision(session: Pick<Session, 'status' | 'rateLimitInfo' | 'outboundPrompts'> | undefined): boolean {
  return session?.status === 'rate_limited'
    && session.rateLimitInfo != null
    && !session.outboundPrompts.some((prompt) => prompt.state === 'queued' && prompt.reason === 'rate_limit')
}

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

export function formatWaited(ms: number): string {
  const mins = Math.max(0, Math.round(ms / 60_000))
  if (mins < 1) return '<1m'
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m > 0 ? `${h}h ${m}m` : `${h}h`
}

const NUMBER_WORDS = new Map([
  ['one', 1], ['two', 2], ['three', 3], ['four', 4], ['five', 5], ['six', 6],
  ['seven', 7], ['eight', 8], ['nine', 9], ['ten', 10], ['twelve', 12],
])

export function formatLimitWindow(rateLimitType?: string): string {
  const raw = rateLimitType?.toLowerCase().replace(/[_-]+/g, ' ').trim()
  if (!raw) return ''

  const digits = raw.match(/(\d+)\s*(w|wk|wks|week|weeks|h|hr|hrs|hour|hours|d|day|days|m|min|mins|minute|minutes)\b/)
  if (digits) return windowLabel(Number(digits[1]), digits[2][0])

  const words = raw.match(/\b([a-z]+)\s+(week|weeks|hour|hours|day|days|minute|minutes)\b/)
  if (words) {
    const spelled = NUMBER_WORDS.get(words[1])
    if (spelled !== undefined) return windowLabel(spelled, words[2][0])
  }

  return raw.includes('week') ? 'weekly' : ''
}

function windowLabel(count: number, unit: string): string {
  if (unit === 'w') return count === 1 ? 'weekly' : `${count}w`
  return `${count}${unit === 'h' ? 'h' : unit === 'd' ? 'd' : 'm'}`
}

export interface QueuedCaption {
  label: string
  detail: string
  clock: string
  canSendNow: boolean
}

export interface QueuedCaptionInput {
  isRateLimited: boolean
  resetsAt?: number | null
  rateLimitType?: string
  now: number
}

export function queuedCaption(
  prompts: OutboundPrompt[],
  { isRateLimited, resetsAt, rateLimitType, now }: QueuedCaptionInput,
): QueuedCaption | null {
  if (prompts.length === 0) return null
  if (prompts.some((prompt) => prompt.held)) return { label: `${prompts.length} queued`, detail: 'held — resume to continue', clock: '', canSendNow: false }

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

  if (isRateLimited && heldByLimit) {
    const window = formatLimitWindow(rateLimitType)
    return {
      label,
      detail: `${window ? `${window} ` : ''}rate limit active — reset time unknown`,
      clock: '',
      canSendNow: true,
    }
  }

  if (heldByLimit) {
    return { label: `${prompts.length} still queued`, detail: 'runs when this turn ends', clock: '', canSendNow: false }
  }

  return { label, detail: 'runs when this turn ends', clock: '', canSendNow: false }
}

export function formatReleaseTime(resetsAt: number): string {
  return new Date(resetsAt * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

export function queuedEntryModel(
  prompt: Pick<OutboundPrompt, 'provider' | 'modelConfig'>,
): { mark: ProviderMarkId; label: string } | null {
  const label = modelName(prompt.provider, prompt.modelConfig?.modelId) ?? providerName(prompt.provider)
  return label ? { mark: providerMark(prompt.provider), label } : null
}

export function canEditQueuedPrompt(prompt: Pick<OutboundPrompt, 'suggestedBy'>): boolean {
  return !prompt.suggestedBy
}
