import { describe, expect, test } from 'bun:test'
import type { SessionSyncFailure } from '@solus/contracts/rpc'
import type { StatusCardState } from '@solus/contracts/types'
import {
  isSessionSyncCard,
  sessionSyncCardView,
  sessionSyncEnd,
  sessionSyncFailureAction,
  sessionSyncFailureText,
} from '@solus/client-core/session-sync-card'

// The sync card a host publishes while it gets a session (portable-sessions
// §19, Part D) names steps and reasons by id. The person reads plain words.

const names = { sourceHost: 'Studio', runHost: 'Laptop', provider: 'Claude Code' }

/** Every reason the contract names. The record type makes a new reason fail to compile here. */
const REASONS: Record<SessionSyncFailure, true> = {
  'provider-unavailable': true, 'seat-required': true, 'model-unavailable': true, 'provider-too-old': true,
  'source-offline': true, 'no-repository': true, 'not-signed-in': true, 'commit-failed': true, 'no-project-checkout': true, diverged: true,
  'code-restore': true, 'thread-conflict': true, interrupted: true, failed: true,
}

function card(fields: Partial<StatusCardState> = {}): StatusCardState {
  return {
    id: 'session-sync-s1',
    title: 'Syncing from 1234-installation…',
    icon: 'server',
    status: 'active',
    steps: ['fetch', 'preflight', 'checkout', 'thread', 'records'].map((id) => ({ id, label: id, status: 'pending' as const })),
    ...fields,
  }
}

describe('a failed sync', () => {
  test('each reason has a plain text and an action', () => {
    // WHY: a failure with no words leaves the person with a dead card.
    for (const reason of Object.keys(REASONS) as SessionSyncFailure[]) {
      const text = sessionSyncFailureText(reason, names)
      expect(text.message.length).toBeGreaterThan(10)
      expect(text.message).not.toContain(reason)
      expect(text.action).toBe(sessionSyncFailureAction(reason))
    }
  })

  test('a missing seat offers the connect flow, an offline source names it and offers Run on', () => {
    expect(sessionSyncFailureText('seat-required', names).action).toBe('connect-seat')
    expect(sessionSyncFailureText('source-offline', names)).toEqual({ message: expect.stringContaining('Studio is offline'), action: null })
    expect(sessionSyncFailureText('no-project-checkout', names).message).toContain('Laptop has no copy of this project')
    expect(sessionSyncFailureText('not-signed-in', names).message).toContain('Sign in on Laptop')
    expect(sessionSyncFailureText('commit-failed', names).message).toContain('last turn on Studio was not saved')
  })
})

describe('the card as the client shows it', () => {
  test('the five steps read as plain labels and the title names the source host, not its id', () => {
    const shown = sessionSyncCardView(card(), names)
    expect(shown.title).toBe('Syncing from Studio')
    expect(shown.steps.map((step) => step.label)).toEqual([
      'Getting the session from Studio',
      'Checking Claude Code',
      'Preparing the code',
      'Restoring the conversation',
      'Finishing',
    ])
  })

  test('the failed step says why; the host words stay as output', () => {
    const failed = card({ status: 'error', syncFailureReason: 'source-offline', steps: [{ id: 'fetch', label: 'fetch', status: 'error', detail: 'socket closed' }] })
    const shown = sessionSyncCardView(failed, names)
    expect(shown.title).toBe('Could not sync to Laptop')
    expect(shown.steps[0]!.detail).toContain('Studio is offline')
    expect(shown.output).toEqual(['socket closed'])
  })

  test('another card is unchanged', () => {
    // WHY: the Run on setup card and the worktree card keep their own words.
    const setup = card({ id: 'remote-dispatch-tab-1' })
    expect(sessionSyncCardView(setup, names)).toBe(setup)
    expect(isSessionSyncCard(setup)).toBe(false)
    expect(isSessionSyncCard(card(), 's1')).toBe(true)
    expect(isSessionSyncCard(card(), 's2')).toBe(false)
  })
})

describe('the sync step of a turn setup card', () => {
  test('its parts read as the sync card steps, and a failed step says why', () => {
    // WHY: docs/plans/continue-on-another-host.md decision 13. A prompt to a
    // host that is behind syncs as a setup step of its turn; the person reads
    // the same words that the sync card gives, on the setup card.
    const setup: StatusCardState = {
      id: 'remote-dispatch-tab-1',
      title: 'Setting up',
      icon: 'server',
      status: 'error',
      syncFailureReason: 'source-offline',
      recovery: 'sync',
      steps: [
        { id: 'sync', label: 'Syncing session', status: 'error', substeps: [{ id: 'fetch', label: 'fetch', status: 'error' }, { id: 'checkout', label: 'checkout', status: 'pending' }] },
        { id: 'agent', label: 'Start agent', status: 'pending' },
      ],
    }
    const shown = sessionSyncCardView(setup, names)
    expect(shown.title).toBe('Setting up')
    expect(shown.steps[0]!.substeps!.map((part) => part.label)).toEqual(['Getting the session from Studio', 'Preparing the code'])
    expect(shown.steps[0]!.detail).toContain('Studio is offline')
    expect(shown.steps[1]).toBe(setup.steps[1]!)
  })
})

describe('the end of a sync', () => {
  test('reads the prepare card and the sync step of a turn setup card alike', () => {
    // WHY: decision 13. A host publishes a prompt's sync as the `sync` step of
    // the turn's setup card, and a prepare's sync as its own card. A reader
    // that waits for one only (the follow of a continuation, the host adoption
    // of a tab) never sees the other end, and waits or adopts nothing.
    const card = (status: StatusCardState['status']): StatusCardState => ({ id: 'session-sync-s1', title: '', icon: 'server', status, steps: [] })
    const setup = (status: StatusCardState['status']): StatusCardState => ({
      id: 'remote-dispatch-s1', title: '', icon: 'server', status: 'active',
      steps: [{ id: 'sync', label: 'Syncing session', status }, { id: 'agent', label: 'Start agent', status: 'pending' }],
    })
    expect(sessionSyncEnd(card('done'), 's1')).toBe('done')
    expect(sessionSyncEnd(card('error'), 's1')).toBe('error')
    expect(sessionSyncEnd(card('active'), 's1')).toBeNull()
    expect(sessionSyncEnd(card('done'), 's2')).toBeNull()
    expect(sessionSyncEnd(setup('done'), 's1')).toBe('done')
    expect(sessionSyncEnd(setup('error'), 's1')).toBe('error')
    expect(sessionSyncEnd(setup('active'), 's1')).toBeNull()
    expect(sessionSyncEnd({ ...setup('done'), steps: [{ id: 'agent', label: 'Start agent', status: 'done' }] }, 's1')).toBeNull()
  })
})
