import { afterAll, describe, expect, mock, test } from 'bun:test'
import type { NormalizedEvent } from '@solus/contracts/types'
import { questionRequestFrom } from '@solus/contracts/session-exchange'
import { continueHostAnswers, parseContinueHostAnswers } from '@solus/contracts/session-continuation'

/**
 * The `continue-host` card of `continue_on_host` (docs/plans/continue-on-another-host.md
 * decision 3) reaches clients as a `question_request` event. Each reader of
 * that event must keep the card's targets, or the card has no host to offer,
 * and every client must answer with the one format that the tool reads
 * (`continueHostAnswers` / `parseContinueHostAnswers` in contracts).
 */

mock.module('svelte-sonner', () => ({ toast: Object.assign(() => '', { success: () => '', error: () => '', info: () => '', dismiss: () => {} }) }))
const runes = globalThis as unknown as { $state?: unknown; $derived?: unknown }
const previousRunes = { $state: runes.$state, $derived: runes.$derived }
runes.$state = Object.assign(<T>(value: T) => value, { snapshot: <T>(value: T) => value, raw: <T>(value: T) => value })
runes.$derived = Object.assign(<T>(value: T) => value, { by: <T>(fn: () => T) => fn() })
afterAll(() => Object.assign(runes, previousRunes))

const { toQuestionRequest } = await import('@solus/workspace-ui/contexts/workspace/session.utils')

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

  test('answers with the format the tool reads', () => {
    expect(parseContinueHostAnswers(continueHostAnswers({ status: 'chosen', hostId: 'install-b' }))).toEqual({ status: 'chosen', hostId: 'install-b' })
    const decline = continueHostAnswers({ status: 'declined' })
    expect('hostId' in decline).toBe(false)
    expect(parseContinueHostAnswers(decline)).toEqual({ status: 'declined' })
    // A bare host id is not an answer: only `status: 'chosen'` moves the session.
    expect(parseContinueHostAnswers({ hostId: 'install-b' })).toBeNull()
  })
})
