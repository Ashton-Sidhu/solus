import { describe, expect, test } from 'bun:test'
import type { HostFact } from '@solus/client-core/host-facts'
import { needsOnlyConnection } from '@solus/contracts/provider-instance-models'
import type { AgentMetadata, StartInfo } from '@solus/contracts/types'
import { buildAgentAvailabilityRows } from '@solus/workspace-ui/lib/agentAvailability'
import { connectionNeededIn, sendsOrConnects } from '@solus/client-core/agent-connection'
import { connectPanelCopy } from '@solus/workspace-ui/components/seats/lib/seat-copy'
import { nextPanelControl, panelKeepsKey } from '@solus/workspace-ui/components/seats/lib/connect-panel-keys'

// The picker's connect panel (design E2): an agent the person has not connected
// on this host stays selectable, and the picker and the composer offer the
// connect in place of what it blocks.

const claude: AgentMetadata = {
  id: 'claude-code', label: 'Claude Code', defaultModel: 'claude-opus-5-5', available: true,
  models: [{ id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' }],
}
const notConnected: AgentMetadata = { ...claude, available: false, needsConnection: true, unavailableReason: 'Not connected' }
const notInstalled: AgentMetadata = { ...claude, available: false, needsConnection: true, unavailableReason: 'Provider binary not found' }

function machine(agents: AgentMetadata[]): HostFact<StartInfo> {
  return { state: 'ready', value: { version: '1', projectPath: '/p', homePath: '/h', agents } }
}

describe('an agent the person can connect', () => {
  test('is one whose only lack is the connection: a missing program cannot be connected', () => {
    expect(needsOnlyConnection(notConnected)).toBe(true)
    expect(needsOnlyConnection(notInstalled)).toBe(false)
    expect(needsOnlyConnection(claude)).toBe(false)
  })

  test('stays selectable in the rail, marked locked; an agent that is not installed stays disabled', () => {
    // WHY: picking it is how the person reaches its connect panel. A disabled
    // row with a tooltip hid the way in.
    expect(buildAgentAvailabilityRows({ 'claude-code': notConnected })).toEqual([
      expect.objectContaining({ id: 'claude-code', enabled: true, locked: true }),
    ])
    expect(buildAgentAvailabilityRows({ 'claude-code': notInstalled })).toEqual([
      expect.objectContaining({ id: 'claude-code', enabled: false, locked: false }),
    ])
    expect(buildAgentAvailabilityRows({ 'claude-code': claude })).toEqual([
      expect.objectContaining({ id: 'claude-code', enabled: true, locked: false }),
    ])
  })
})

describe('whether the picker and the composer offer the connect', () => {
  test('only once the host has said the agent is not connected: never while it loads or failed', () => {
    // WHY: a panel that shows and then goes reads as a broken picker.
    expect(connectionNeededIn({ state: 'loading' }, 'claude-code')).toBe(false)
    expect(connectionNeededIn({ state: 'error', message: 'down' }, 'claude-code')).toBe(false)
    expect(connectionNeededIn(machine([notConnected]), 'claude-code')).toBe(true)
    expect(connectionNeededIn(machine([claude]), 'claude-code')).toBe(false)
    expect(connectionNeededIn(machine([notInstalled]), 'claude-code')).toBe(false)
    expect(connectionNeededIn(machine([notConnected]), null)).toBe(false)
  })

  test('the send button connects while the agent needs it, and steering a running turn needs no seat', () => {
    expect(sendsOrConnects({ needsConnection: true, isBusy: false })).toBe('connect')
    expect(sendsOrConnects({ needsConnection: false, isBusy: false })).toBe('send')
    // A steer runs on the turn author's seat.
    expect(sendsOrConnects({ needsConnection: true, isBusy: true })).toBe('send')
  })
})

describe('the words of the connect panel', () => {
  test('names the account and the model families the person gets', () => {
    expect(connectPanelCopy('claude-code', 'Claude Code', ['Opus 5.5', 'Sonnet 5.5', 'Haiku 5.5', 'Fable 5.2'])).toEqual({
      title: 'Connect Claude Code',
      detail: 'Sign in with your Claude account to use Opus, Sonnet, Haiku and Fable. Your draft stays as it is.',
      signIn: 'Sign in with Claude',
    })
  })

  test('keeps whole names when families repeat, and says how many more there are', () => {
    expect(connectPanelCopy('codex', 'Codex', ['Gpt 6.2 Astra', 'Gpt 6.2 Sol']).detail)
      .toBe('Sign in with your ChatGPT account to use Gpt 6.2 Astra and Gpt 6.2 Sol. Your draft stays as it is.')
    expect(connectPanelCopy('codex', 'Codex', ['A 1', 'B 1', 'C 1', 'D 1', 'E 1', 'F 1']).detail)
      .toBe('Sign in with your ChatGPT account to use A, B, C, D and 2 more. Your draft stays as it is.')
    expect(connectPanelCopy('antigravity', 'Google Antigravity', []).detail)
      .toBe('Sign in with your Google account to use Google Antigravity. Your draft stays as it is.')
  })
})

describe('the keys of the connect panel inside the picker', () => {
  // WHY: the menu closes on Tab and jumps to a row on a typed letter. A token
  // could not be typed, and Tab could not reach the panel's second button.
  test('keeps Tab, letters, and every key in its token field; Escape and ← still belong to the picker', () => {
    expect(panelKeepsKey('Tab', false)).toBe(true)
    expect(panelKeepsKey('a', false)).toBe(true)
    expect(panelKeepsKey('ArrowLeft', true)).toBe(true)
    expect(panelKeepsKey('Escape', true)).toBe(false)
    expect(panelKeepsKey('ArrowLeft', false)).toBe(false)
    expect(panelKeepsKey('Enter', false)).toBe(false)
  })

  test('↑ and ↓ move between its controls and stop at the ends', () => {
    expect(nextPanelControl(2, 0, 'ArrowDown')).toBe(1)
    expect(nextPanelControl(2, 1, 'ArrowDown')).toBe(1)
    expect(nextPanelControl(2, 0, 'ArrowUp')).toBe(0)
  })
})
