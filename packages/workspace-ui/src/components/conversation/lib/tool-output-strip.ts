import { tick } from 'svelte'
import type { Message } from '@solus/contracts/types'
import type { Turn } from './turns'

export function turnStripTools(turn: Turn): Message[] {
  return turn.body.flatMap((item) => (item.kind === 'tool-group' ? item.messages : []))
}

export function toolGroupOf(turn: Turn, toolId: string): Message[] | null {
  for (const item of turn.body) {
    if (item.kind === 'tool-group' && item.messages.some((message) => message.id === toolId)) return item.messages
  }
  return null
}

export async function focusToolLine(chip: HTMLElement, toolId: string): Promise<void> {
  const turn = chip.closest('[data-slot="transcript-turn"]')
  await tick()
  const line = turn?.querySelector<HTMLElement>(`[data-tool-call-id="${CSS.escape(toolId)}"]`)
  line?.focus({ preventScroll: true })
  line?.scrollIntoView({ block: 'nearest' })
}
