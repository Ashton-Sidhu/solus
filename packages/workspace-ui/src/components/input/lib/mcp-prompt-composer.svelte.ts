import type { IntegrationPrompt, IntegrationPromptSignIn } from '@solus/contracts/integrations/prompts'
import type { Attachment } from '@solus/contracts/types'
import { mcpListPlace } from '@solus/client-core/mcp-scope'
import { filledArguments, promptFromLine, promptStart, type ArgumentValue } from '@solus/client-core/integration-prompts'
import { mcpStore } from '../../../contexts/mcp'


export type McpPromptChoice =
  | { kind: 'prompt'; prompt: IntegrationPrompt }
  | { kind: 'sign-in'; server: Pick<IntegrationPromptSignIn, 'integrationId' | 'integrationName'> }

export interface McpPromptForm {
  prompt: IntegrationPrompt
  values: ArgumentValue[]
  isSending: boolean
  error: string
}

interface McpPromptComposerDeps {
  serverId(): string | undefined
  codebaseId(): string | null
  projectPath(): string | undefined
  sessionId(): string | null
  draftId(): string | undefined
  send(text: string, attachments: Attachment[]): boolean
  report(message: string): void
  openSignIn(server: Pick<IntegrationPromptSignIn, 'integrationId' | 'integrationName'>): void
  setComposerText(text: string): void
  clearComposer(): void
  refocus(): void
}

export type McpPromptComposer = ReturnType<typeof useMcpPromptComposer>

export function useMcpPromptComposer(deps: McpPromptComposerDeps) {
  let form = $state<McpPromptForm | null>(null)
  let isExpanding = false

  function knownPrompts(): IntegrationPrompt[] {
    const serverId = deps.serverId()
    return serverId ? mcpStore.prompts.listFor(serverId, mcpListPlace(deps.codebaseId(), deps.projectPath())).prompts : []
  }

  async function expand(prompt: IntegrationPrompt, values: ArgumentValue[]): Promise<void> {
    const serverId = deps.serverId()
    if (!serverId || isExpanding) return
    isExpanding = true
    const sessionId = deps.sessionId()
    const draftId = deps.draftId()
    try {
      const answer = await mcpStore.prompts.expand(serverId, {
        integrationId: prompt.integrationId,
        name: prompt.name,
        arguments: filledArguments(values),
        ...(sessionId ? { sessionId } : draftId ? { draftId } : {}),
      })
      if (answer.kind === 'connection-required') {
        form = null
        deps.openSignIn(answer)
        return
      }
      const attachments = answer.attachments.map((attachment) => ({ ...attachment, hostServerId: serverId }))
      if (!deps.send(answer.text, attachments)) {
        if (form) form = { ...form, isSending: false, error: 'The message was not sent.' }
        return
      }
      form = null
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (form) form = { ...form, isSending: false, error: message }
      else {
        deps.report(message)
        deps.refocus()
      }
    } finally {
      isExpanding = false
    }
  }

  function start(prompt: IntegrationPrompt, rest: string): void {
    const next = promptStart(prompt, rest)
    if (next.kind === 'refused') {
      deps.report(next.message)
      deps.refocus()
    } else if (next.kind === 'form') form = { prompt, values: next.values, isSending: false, error: '' }
    else void expand(prompt, next.values)
  }

  return {
    get form() {
      return form
    },
    startFromLine(line: string): boolean {
      const found = promptFromLine(line, knownPrompts())
      if (!found) return false
      start(found.prompt, found.rest)
      return true
    },
    choose(choice: McpPromptChoice): void {
      if (choice.kind === 'sign-in') {
        deps.clearComposer()
        deps.openSignIn(choice.server)
        return
      }
      if (choice.prompt.arguments.length === 1) {
        deps.setComposerText(`${choice.prompt.command} `)
        deps.refocus()
        return
      }
      deps.clearComposer()
      start(choice.prompt, '')
    },
    submitForm(values: ArgumentValue[]): void {
      if (!form) return
      form = { ...form, values, isSending: true, error: '' }
      void expand(form.prompt, values)
    },
    closeForm(): void {
      form = null
      deps.refocus()
    },
  }
}
