import { afterAll, describe, expect, mock, test } from 'bun:test'

/**
 * A prompt to a host that is behind syncs as a setup step of its turn
 * (docs/plans/continue-on-another-host.md decision 13). A failed sync leaves a
 * failed turn, and Retry runs the same prompt again, with its sync. Retry acts
 * only on that card: a click on a card that changed must not resend a prompt.
 */

mock.module('@solus/workspace-ui/lib/analytics', () => ({ track: () => {} }))
mock.module('@solus/workspace-ui/lib/toasts', () => ({ toasts: { error: () => {}, success: () => {} } }))
const focusRequests: Array<string | undefined> = []
mock.module('@solus/workspace-ui/lib/inputFocus', () => ({
  FOCUS_INPUT_EVENT: 'solus:focus-input',
  requestInputFocus: (target?: { tabId?: string }) => { focusRequests.push(target?.tabId) },
  blurActiveTextInputOnMobile: () => {},
}))
const globals = globalThis as unknown as { $state?: unknown; $derived?: unknown; $effect?: unknown }
const previous = { $state: globals.$state, $derived: globals.$derived, $effect: globals.$effect }
globals.$state = Object.assign(<T>(value: T) => value, { snapshot: <T>(value: T) => value, raw: <T>(value: T) => value })
globals.$derived = Object.assign(<T>(value: T) => value, { by: <T>(fn: () => T) => fn() })
globals.$effect = Object.assign(() => {}, { root: () => () => {}, pre: () => {}, tracking: () => false })
afterAll(() => Object.assign(globals, previous))

const { SessionControls } = await import('@solus/workspace-ui/contexts/workspace/session-controls')

function controls(session: { status: string; statusCard: { recovery?: string } | null }) {
  const retries: Array<{ tabId: string; recoverSetup: boolean }> = []
  const workspace = {
    sessionFor: (tabId: string) => (tabId === 'tab-1' ? session : undefined),
    dispatch: { retryLastMessage: (tabId: string, recoverSetup: boolean) => retries.push({ tabId, recoverSetup }) },
  }
  // SAFETY: SessionControls reads only sessionFor and dispatch on this path.
  return { sessionControls: new SessionControls(workspace as unknown as ConstructorParameters<typeof SessionControls>[0]), retries }
}

describe('Retry on a failed sync setup', () => {
  test('runs the failed turn again, clears the card, and returns focus to the composer', () => {
    focusRequests.length = 0
    const session = { status: 'failed', statusCard: { recovery: 'sync' } }
    const { sessionControls, retries } = controls(session)
    sessionControls.retrySyncSetup('tab-1')
    expect(retries).toEqual([{ tabId: 'tab-1', recoverSetup: true }])
    expect(session.statusCard).toBeNull()
    expect(focusRequests).toEqual(['tab-1'])
  })

  test('sends nothing for another recovery or a turn that is not failed', () => {
    for (const session of [{ status: 'failed', statusCard: { recovery: 'worktree' } }, { status: 'idle', statusCard: { recovery: 'sync' } }]) {
      const { sessionControls, retries } = controls(session)
      sessionControls.retrySyncSetup('tab-1')
      expect(retries).toEqual([])
    }
  })
})
