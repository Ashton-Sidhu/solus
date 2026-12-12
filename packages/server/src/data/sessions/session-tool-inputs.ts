import { createHash } from 'node:crypto'
import { viewedImagePath } from '@solus/client-core/viewed-workspace-image'
import { z } from 'zod'
import { isArtifactRenderTool } from '@solus/contracts/agent-tools'
import { orchestrationToolOf } from '@solus/contracts/session-exchange'
import type { SessionLoadMessage, WireSessionLoadMessage, SessionToolInput } from '@solus/contracts/session-history'


const CARD_INPUT_TOOLS = [
  'create_work', 'render_artifact', 'update_work', 'manage_automations', 'create_automation', 'update_automation',
  'AskUserQuestion', 'request_user_input',
  'claude_subagent', 'codex_subagent', 'spawnAgent',
]

function inputKey(message: Pick<SessionLoadMessage, 'toolName' | 'toolInput'>): string {
  return createHash('sha256').update(message.toolName ?? '').update('\0').update(message.toolInput ?? '').digest('hex')
}

const SUMMARY_STRING_LIMIT = 256

function summarizeToolInput(toolInput: string): string | null | undefined {
  let dropped = false
  try {
    const summary = JSON.stringify(JSON.parse(toolInput), (_key, value) => {
      if (typeof value !== 'string' || value.length <= SUMMARY_STRING_LIMIT) return value
      dropped = true
      return undefined
    })
    return dropped ? summary : null
  } catch {
    return undefined
  }
}

export function deferSessionToolInputs(messages: WireSessionLoadMessage[]): WireSessionLoadMessage[] {
  return messages.map((message) => {
    if (message.role !== 'tool' || !message.toolInput || message.isSubagent || message.parentToolUseId
      || message.toolStatus === 'running' || message.toolStatus === 'error' || message.status === 'error'
      || message.toolName === 'ImageGeneration'
      || message.toolName === 'Task' || message.toolName === 'Agent'
      || orchestrationToolOf(message.toolName) !== null
      || CARD_INPUT_TOOLS.some((name) => message.toolName?.endsWith(name))) return message
    const { toolInput, ...rest } = message
    const summary = summarizeToolInput(toolInput)
    if (summary === null) return message
    const deferred: WireSessionLoadMessage = { ...rest, toolInputKey: inputKey(message) }
    const imagePath = viewedImagePath(message.toolName, toolInput, message.toolStatus ?? 'completed')
    if (imagePath) deferred.viewedImagePath = imagePath
    if (summary !== undefined) deferred.toolInput = summary
    return deferred
  })
}

const MAX_INLINE_ARTIFACT_CHARS = 64 * 1024
const savedArtifactInput = z.object({ html: z.string() }).loose()

export function deferSavedArtifactHtml(messages: WireSessionLoadMessage[]): WireSessionLoadMessage[] {
  const savedToolIds = new Set(messages.flatMap((message) => {
    if (!message.artifactWorkRef?.contentVersion) return []
    if (message.role === 'tool_result' && message.toolResultForId) return [message.toolResultForId]
    if (message.role === 'tool' && message.toolId) return [message.toolId]
    return []
  }))
  const newest = messages.findLast((message) => message.role === 'tool' && isArtifactRenderTool(message.toolName))
  return messages.map((message) => {
    if (message.role !== 'tool' || !message.toolInput || !message.toolId || !savedToolIds.has(message.toolId)
      || (message === newest && message.toolInput.length <= MAX_INLINE_ARTIFACT_CHARS)
      || !isArtifactRenderTool(message.toolName) || !message.toolInput.includes('"html"')) return message
    try {
      const input = savedArtifactInput.safeParse(JSON.parse(message.toolInput))
      if (!input.success) return message
      const { html: _html, ...rest } = input.data
      return { ...message, toolInput: JSON.stringify(rest), toolInputKey: inputKey(message) }
    } catch {
      return message
    }
  })
}

export function selectSessionToolInputs(messages: SessionLoadMessage[], keys: string[]): SessionToolInput[] {
  const pending = new Set(keys)
  const result: SessionToolInput[] = []
  for (const message of messages) {
    if (message.role !== 'tool' || !message.toolInput) continue
    const key = inputKey(message)
    if (!pending.delete(key)) continue
    result.push({ key, toolInput: message.toolInput })
    if (pending.size === 0) break
  }
  return result
}
