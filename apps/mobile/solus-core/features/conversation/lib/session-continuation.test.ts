import { expect, it } from 'vite-plus/test'
import type { SessionContinuation, SessionContinuationTarget } from '@solus/contracts/session-continuation'
import type { StatusCardState } from '@solus/contracts/types'
import { answeredContinueHost, continueBlock, continueHostChoice, continuePickerRows, continueTargetRows, continuedKey, syncSetupCardView } from './session-continuation'

const win: SessionContinuationTarget = { hostId: 'win', label: 'Windows box', os: 'windows', reason: null }
const lab: SessionContinuationTarget = { hostId: 'lab', label: 'Lab', os: 'linux', reason: 'Offline' }
const pending: SessionContinuation = { state: 'pending', targetHostId: 'win', targetLabel: 'Windows box', acceptedAt: 1 }

// One continuation at a time, only for a person who may prompt, and never past a prompt that waits on this phone.
it('blocks a new continuation while one is under way, without drive, or with an unsent prompt', () => {
  const open = { continuation: null, mayDrive: true, hasUnsentPrompts: false }
  expect(continueBlock(open)).toBeNull()
  expect(continueBlock({ ...open, continuation: pending })).toEqual({ kind: 'pending', host: 'Windows box' })
  expect(continueBlock({ ...open, continuation: { state: 'continuing', targetHostId: 'win', targetLabel: 'Windows box', step: 'sync' } })).toEqual({ kind: 'continuing', host: 'Windows box' })
  expect(continueBlock({ ...open, mayDrive: false })).toEqual({ kind: 'no-drive' })
  expect(continueBlock({ ...open, hasUnsentPrompts: true })).toEqual({ kind: 'unsent' })
  // The same block is the same object: an atom that reads it again does not change.
  expect(continueBlock({ ...open, continuation: pending })).toBe(continueBlock({ ...open, continuation: { ...pending } }))
  // A failed or finished one does not hold the session: Try again opens the sheet.
  expect(continueBlock({ ...open, continuation: { state: 'failed', targetHostId: 'win', targetLabel: 'Windows box', reason: 'failed', message: 'x' } })).toBeNull()
})

it("disables a host with the host's reason, every host while the session is blocked, and all while one starts", () => {
  expect(continueTargetRows([win, lab], null, null).map((row) => row.disabled)).toEqual([false, true])
  expect(continueTargetRows([win, lab], continueBlock({ continuation: pending, mayDrive: true, hasUnsentPrompts: false }), null).map((row) => row.disabled)).toEqual([true, true])
  expect(continueTargetRows([win, lab], null, 'win').map((row) => row.disabled)).toEqual([true, true])
})

// The draft's Environment screen in its continue mode: the session's host checked first, a host that cannot take it disabled with its reason.
it('lists the current host first, then the targets, each that cannot take the session disabled with its reason', () => {
  const rows = continuePickerRows({ hostId: 'mac', label: 'Mac' }, [win, lab], null, null)
  expect(rows).toEqual([
    { hostId: 'mac', label: 'Mac', reason: null, isCurrent: true, disabled: false },
    { hostId: 'win', label: 'Windows box', reason: null, isCurrent: false, disabled: false },
    { hostId: 'lab', label: 'Lab', reason: 'Offline', isCurrent: false, disabled: true },
  ])
  // While one starts, nothing else is pressed.
  expect(continuePickerRows({ hostId: 'mac', label: 'Mac' }, [win, lab], null, 'win').map((row) => row.disabled)).toEqual([true, true, true])
})

it("chooses the agent's host on the card until the person picks another, never one that cannot take the session", () => {
  const ask = { chosenHostId: 'win', reason: 'Tests need Windows.', targets: [win, lab] }
  expect(continueHostChoice(ask, null)).toBe(win)
  expect(continueHostChoice({ ...ask, chosenHostId: 'lab' }, null)).toBeNull()
  expect(continueHostChoice({ ...ask, chosenHostId: undefined }, null)).toBeNull()
  expect(continueHostChoice({ ...ask, chosenHostId: undefined }, 'win')).toBe(win)
})

it('says what an answered card chose', () => {
  const ask = { targets: [win] }
  expect(answeredContinueHost(ask, { status: 'chosen', hostId: 'win' })).toEqual({ kind: 'chosen', label: 'Windows box' })
  expect(answeredContinueHost(ask, { status: 'declined' })).toEqual({ kind: 'declined' })
  // The host records the chosen host's label: the line names it when the card no longer lists the host.
  expect(answeredContinueHost(undefined, { status: 'chosen', hostId: 'win', hostLabel: 'Windows box' })).toEqual({ kind: 'chosen', label: 'Windows box' })
})

it('keys a finished continuation once, by its target and time', () => {
  expect(continuedKey('s1', pending)).toBeNull()
  expect(continuedKey('s1', { state: 'continued', targetHostId: 'win', targetLabel: 'Windows box', at: 5 })).toBe('s1 win 5')
})

it('names the sync sub-steps and says why the sync failed', () => {
  const card: StatusCardState = {
    id: 'worktree-s1', title: 'Setup stopped', icon: 'server', status: 'error', recovery: 'sync', syncFailureReason: 'provider-unavailable',
    steps: [
      { id: 'sync', label: 'Syncing session', status: 'error', detail: 'exit 1', substeps: [{ id: 'fetch', label: 'fetch', status: 'done' }, { id: 'preflight', label: 'preflight', status: 'error' }] },
      { id: 'agent', label: 'Start agent', status: 'pending' },
    ],
  }
  const shown = syncSetupCardView(card, { sourceHost: 'Mac', runHost: 'Windows box', provider: 'Claude' })
  expect(shown.steps[0]!.substeps!.map((substep) => substep.label)).toEqual(['Getting the session from Mac', 'Checking Claude'])
  expect(shown.steps[0]!.detail).toBe('Claude is not installed on Windows box. Install it there.')
  expect(shown.steps[1]).toBe(card.steps[1])
  const plain = { ...card, steps: [card.steps[1]!] }
  expect(syncSetupCardView(plain, { sourceHost: 'Mac', runHost: 'Windows box', provider: 'Claude' })).toBe(plain)
})
