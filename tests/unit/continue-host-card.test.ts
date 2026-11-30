import { afterAll, describe, expect, mock, test } from 'bun:test'
import type { NormalizedEvent } from '@solus/contracts/types'
import { questionRequestFrom } from '@solus/contracts/session-exchange'

/**
 * The `continue-host` card of `continue_on_host` (docs/plans/continue-on-another-host.md
 * decision 3) reaches clients as a `question_request` event. Each reader of
 * that event must keep the card's targets, or the card has no host to offer,
 * and the answer must use the keys the host reads: `hostId` continues, any
 * other answer declines.
 */

mock.module('svelte-sonner', () => ({ toast: Object.assign(() => '', { success: () => '', error: () => '', info: () => '', dismiss: () => {} }) }))
const runes = globalThis as unknown as { $state?: unknown; $derived?: unknown }
const previousRunes = { $state: runes.$state, $derived: runes.$derived }
runes.$state = Object.assign(<T>(value: T) => value, { snapshot: <T>(value: T) => value, raw: <T>(value: T) => value })
runes.$derived = Object.assign(<T>(value: T) => value, { by: <T>(fn: () => T) => fn() })
afterAll(() => Object.assign(runes, previousRunes))

const { toQuestionRequest } = await import('@solus/workspace-ui/contexts/workspace/session.utils')
const { continueHostAnswers } = await import('@solus/workspace-ui/components/servers/lib/continue-on-host')

const EVENT: Extract<NormalizedEvent, { type: 'question_request' }> = {
  type: 'question_request',
  questionId: 'q-1',
  questions: [],
  kind: 'continue-host',
  continueHost: {
    chosenHostId: 'install-b',
    reason: 'The build needs Windows.',
    targets: [{ hostId: 'install-b', label: 'Studio', os: 'windows', reason: null }],
  },
}

describe('the continue-host card', () => {
  test('keeps its targets in this tab and in a conversation that shows another session card', () => {
    expect(toQuestionRequest(EVENT)).toMatchObject({ kind: 'continue-host', continueHost: EVENT.continueHost })
    expect(questionRequestFrom(EVENT)).toMatchObject({ kind: 'continue-host', continueHost: EVENT.continueHost })
  })

  test('answers with the keys the host reads', () => {
    expect(continueHostAnswers({ hostId: 'install-b' })).toEqual({ hostId: 'install-b' })
    const decline = continueHostAnswers('declined')
    expect(decline).toEqual({ decline: 'true' })
    expect('hostId' in decline).toBe(false)
  })
})
