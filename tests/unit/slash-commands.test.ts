import { describe, expect, mock, test } from 'bun:test'
import { asHostApi } from '@solus/client-core/host-api'
import type { SlashCommandRunContext } from '@solus/workspace-ui/components/input/slash-commands'
import type { AgentAuthTarget } from '@solus/contracts/agent-auth'

// The sign-in commands use renderer stores. Parsing and clearing a draft do not.
const started: Array<{ serverId: string; sessionId: string; target: AgentAuthTarget }> = []
mock.module('@solus/workspace-ui/contexts', () => ({
  agentAuthStore: {
    start: (serverId: string, sessionId: string, target: AgentAuthTarget) => { started.push({ serverId, sessionId, target }) },
  },
  seatsStore: {},
  seatProviderOf: (provider: string | null) => provider,
}))
const { SLASH_COMMANDS, parseReviewCommand } = await import('@solus/workspace-ui/components/input/slash-commands')

describe('Solus slash commands', () => {
  test('parses the exact review command family and defaults bare review to working tree', () => {
    expect(parseReviewCommand('/review')).toEqual({ mode: 'working-tree' })
    expect(parseReviewCommand('/review:working-tree')).toEqual({ mode: 'working-tree' })
    expect(parseReviewCommand('/review-guide explain the tests')).toEqual({ mode: 'session', argument: 'explain the tests' })
    expect(parseReviewCommand('/review:session')).toBeNull()
    expect(parseReviewCommand('/review:branch')).toEqual({ mode: 'branch' })
    expect(parseReviewCommand('/review:branch main')).toEqual({ mode: 'branch', argument: 'main' })
    expect(parseReviewCommand('/review:pr')).toEqual({ mode: 'pr' })
    expect(parseReviewCommand('/review https://github.com/acme/app/pull/42')).toEqual({
      mode: 'pr',
      argument: 'https://github.com/acme/app/pull/42',
    })
    expect(parseReviewCommand('/reviewer')).toBeNull()
    expect(parseReviewCommand('/review not-a-pr-url')).toBeNull()
  })

  test('/clear clears the current conversation', () => {
    let clearedConversations = 0
    const clear = SLASH_COMMANDS.find((command) => command.command === '/clear')
    const context: SlashCommandRunContext = {
      api: asHostApi({}),
      argument: '',
      sessionId: null,
      provider: null,
      // SAFETY: /clear does not read IPC context; this test exercises only its
      // renderer callback and supplies every callback in the command contract.
      ipcContext: undefined as never,
      clearCurrentConversation: () => clearedConversations++,
      addSystemMessage: () => {},
      appendGlobalInstructions: () => {},
      requestInputFocus: () => {},
    }

    clear?.run?.(context)

    expect(clearedConversations).toBe(1)
  })

  // WHY: a person signs in to Claude Design or an MCP server before their first
  // message, from the new-session draft. The card stands where the command ran,
  // and a draft's session takes the draft's id, so keying the flow by that id
  // keeps the card on screen when the draft becomes a conversation.
  describe('a sign-in command run from a draft', () => {
    const fromDraft = (argument: string): SlashCommandRunContext & { notices: string[] } => {
      const notices: string[] = []
      return {
        notices,
        api: asHostApi({}),
        argument,
        serverId: 'host-1',
        sessionId: null,
        draftId: 'draft-1',
        provider: 'claude-code',
        // SAFETY: the sign-in commands read only the working directory of the IPC context.
        ipcContext: { session: { workingDirectory: '/repo' } } as never,
        clearCurrentConversation: () => {},
        addSystemMessage: (message) => notices.push(message),
        appendGlobalInstructions: () => {},
        requestInputFocus: () => {},
      }
    }
    const command = (name: string) => SLASH_COMMANDS.find((each) => each.command === name)!

    test('/design-login starts the sign-in for the draft', () => {
      started.length = 0
      const context = fromDraft('')
      command('/design-login').run?.(context)
      expect(started).toEqual([{ serverId: 'host-1', sessionId: 'draft-1', target: { kind: 'claude-design' } }])
      expect(context.notices).toEqual([])
    })

    test('/mcp login starts the sign-in for the draft', () => {
      started.length = 0
      const context = fromDraft('sentry')
      command('/mcp login').run?.(context)
      expect(started).toEqual([{
        serverId: 'host-1',
        sessionId: 'draft-1',
        target: { kind: 'mcp', provider: 'claude-code', server: 'sentry', cwd: '/repo' },
      }])
    })
  })
})
