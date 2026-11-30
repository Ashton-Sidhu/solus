import { hostNoticeKind, watchNotification } from '@solus/client-core/host-notice'
import { toolFeedBody, userMessageBody } from '@solus/contracts/session-feed-item'
import { splitPromptFiles, stripSessionReferenceContext } from '@solus/contracts/injected-context'
import { isArtifactRenderTool } from '@solus/contracts/agent-tools'
import { isQuestionTool } from '@solus/contracts/question-history'
import { isSecretTool, secretOutcomesFromResult } from '@solus/contracts/secret-request'
import { isSessionStartTool, orchestrationToolOf, parseExchangeTags, parseOrchestrationItems } from '@solus/contracts/session-exchange'
import type { ExchangeProgress, NormalizedEvent, WireNormalizedEvent } from '@solus/contracts/types'
import type { AgentConversationResultProjection, SessionLoadMessage, WireSessionLoadMessage } from '@solus/contracts/session-history'

export const ERROR_HEAD_MAX_BYTES = 2 * 1024

interface AgentConversationProjection {
  agentConversationResults?: AgentConversationResultProjection[]
}

export function serializedBytes<T>(value: T): number {
  return Buffer.byteLength(JSON.stringify(value))
}

export function projectSessionEvent(event: NormalizedEvent): WireNormalizedEvent | null {
  if (event.type === 'tool_result') {
    if (event.isAsyncLaunch && !event.isError) return null
    if (event.isSubagentReport || event.toolUseId === event.parentToolUseId) {
      const projected: WireNormalizedEvent = {
        type: 'subagent_report',
        toolUseId: event.toolUseId,
        text: event.content,
      }
      if (event.isError) projected.isError = true
      return projected
    }
    const projected: WireNormalizedEvent = {
      type: 'tool_result',
      toolUseId: event.toolUseId,
      status: event.isError ? 'error' : 'ok',
      contentBytes: Buffer.byteLength(event.content),
    }
    if (event.parentToolUseId) projected.parentToolUseId = event.parentToolUseId
    if (event.isError) projected.errorHead = utf8Head(event.content)
    if (event.toolImages) projected.toolImages = event.toolImages
    if (event.toolAudio) projected.toolAudio = event.toolAudio
    if (event.toolLeftOut) projected.toolLeftOut = event.toolLeftOut
    const secretOutcomes = event.isError ? undefined : secretOutcomesFromResult(event.content)
    if (secretOutcomes) projected.secretOutcomes = secretOutcomes
    return projected
  }

  if (event.type === 'tool_call' || event.type === 'tool_call_update') {
    const { content: _content, ...projected } = event
    return projected
  }

  return event
}

/** Keep the old page format for readers that parse composer file lines themselves. */
export function projectPromptFiles(messages: WireSessionLoadMessage[]): WireSessionLoadMessage[] {
  return messages.map(message => {
    if (message.role !== 'user' || message.attachedFilePaths || !message.content.startsWith('[Attached file: ')) return message
    const { text, paths } = splitPromptFiles(stripSessionReferenceContext(message.content))
    return paths.length ? { ...message, content: text, attachedFilePaths: paths } : message
  })
}

function hasToolCard(row: WireSessionLoadMessage): boolean {
  return !!(isSubagentTool(row) || row.report || row.toolImages?.length || row.toolAudio?.length ||
    row.toolLeftOut?.length || row.secretOutcomes?.length)
}

/** Keep Solus card metadata and row order. Send each message or structured input once. */
export function withTurnItemBodies(messages: WireSessionLoadMessage[]): WireSessionLoadMessage[] {
  return messages.map(row => {
    if (row.activity || row.compaction || row.parentToolUseId) return row
    if (row.role === 'assistant' && row.content.trim()) {
      return { ...row, content: '', turnItem: { type: 'assistant_message', text: row.content, streaming: false } }
    }
    if (row.role === 'user') {
      const notice = row.sender ? null : hostNoticeKind(row)
      const monitor = notice === 'resource-watch' || notice === 'pull-request-watch' ? watchNotification(row.content, notice) : null
      return { ...row, content: '', turnItem: userMessageBody(row.content, row.sender, !!notice, monitor ?? undefined) }
    }
    if (row.role !== 'tool' || !row.toolId || !row.toolName || hasToolCard(row)) return row
    const turnItem = toolFeedBody(row.toolName, row.toolInput ?? null)
    // Only omit a raw input when its exact spelling is recoverable. Other
    // clients and rich cards can need whitespace, quoted strings or shell arguments.
    if (turnItem.type === 'dynamic_tool' && turnItem.input !== null && row.toolInput && JSON.stringify(turnItem.input) === row.toolInput) {
      const { toolInput: _raw, ...metadata } = row
      return { ...metadata, turnItem }
    }
    return { ...row, turnItem }
  })
}

export function projectSessionHistory(messages: SessionLoadMessage[]): WireSessionLoadMessage[] {
  const toolNameById = new Map<string, string>()
  const subagentToolIds = new Set<string>()
  for (const message of messages) {
    if (message.role !== 'tool' || !message.toolId) continue
    if (message.toolName) toolNameById.set(message.toolId, message.toolName)
    if (isSubagentTool(message)) subagentToolIds.add(message.toolId)
  }

  return messages.map((message) => {
    if (message.role === 'tool_result') {
      const { toolResultIsError, ...base } = message
      const toolName = message.toolResultForId ? toolNameById.get(message.toolResultForId) : undefined
      const status = toolResultIsError ? 'error' : 'ok'
      if (message.toolResultForId && subagentToolIds.has(message.toolResultForId)) {
        return { ...base, content: '', report: message.content, status }
      }
      const projected: WireSessionLoadMessage = {
        ...base,
        content: '',
        status,
        contentBytes: Buffer.byteLength(message.content),
      }
      if (toolResultIsError) projected.errorHead = utf8Head(message.content)
      if (isQuestionTool(toolName) && message.content) projected.questionResult = utf8Head(message.content)
      Object.assign(projected, secretProjection(toolName, message.content, toolResultIsError))
      Object.assign(projected, agentConversationProjection(toolName, message.content))
      Object.assign(projected, artifactProjection(toolName, message.content, toolResultIsError))
      return projected
    }

    if (message.role !== 'tool' || !message.content) return message

    if (isSubagentTool(message)) {
      return { ...message, content: '', report: message.content, status: message.toolStatus === 'error' ? 'error' : 'ok' }
    }

    const projected: WireSessionLoadMessage = {
      ...message,
      content: '',
      status: message.toolStatus === 'error' ? 'error' : 'ok',
      contentBytes: Buffer.byteLength(message.content),
    }
    if (message.toolStatus === 'error') projected.errorHead = utf8Head(message.content)
    if (isQuestionTool(message.toolName)) projected.questionResult = utf8Head(message.content)
    Object.assign(projected, secretProjection(message.toolName, message.content, message.toolStatus === 'error'))
    Object.assign(projected, agentConversationProjection(message.toolName, message.content))
    Object.assign(projected, artifactProjection(message.toolName, message.content, message.toolStatus === 'error'))
    return projected
  })
}

/**
 * Each orchestration result with where its exchange stands now. Call it as the
 * last synchronous step before the reply is sent: an update the host emits
 * after this read then reaches the client after the page, never before it.
 */
export function withExchangeProgress(
  messages: WireSessionLoadMessage[],
  progressOf: (exchangeId: string) => ExchangeProgress | undefined,
): WireSessionLoadMessage[] {
  return messages.map((message) => {
    const results = message.agentConversationResults
    if (!results?.some((result) => result.messageId && progressOf(result.messageId))) return message
    return { ...message, agentConversationResults: results.map((result) => {
      const progress = result.messageId ? progressOf(result.messageId) : undefined
      return progress ? { ...result, progress } : result
    }) }
  })
}

function secretProjection(toolName: string | undefined, content: string, failed?: boolean): Pick<WireSessionLoadMessage, 'secretOutcomes'> {
  const secretOutcomes = !failed && isSecretTool(toolName) ? secretOutcomesFromResult(content) : undefined
  return secretOutcomes ? { secretOutcomes } : {}
}

function artifactProjection(toolName: string | undefined, content: string, failed?: boolean): Pick<WireSessionLoadMessage, 'artifactWorkRef' | 'workUpdateSucceeded' | 'workContentVersion'> {
  if (failed) return {}
  const match = isArtifactRenderTool(toolName)
    ? /Rendered "([\s\S]*?)" in the conversation and saved it as an artifact \(id: ([^\s)]+)\)/.exec(content)
    : toolName?.endsWith('update_work')
      ? /Updated "([\s\S]*?)" \(artifact, id: ([^\s)]+)\)/.exec(content)
      : null
  const result: Pick<WireSessionLoadMessage, 'artifactWorkRef' | 'workUpdateSucceeded' | 'workContentVersion'> = {}
  if (match) {
    // A new work's first body is version 1; an update receipt names its version.
    const contentVersion = isArtifactRenderTool(toolName) ? 1 : Number(/New content_version: (\d+)/.exec(content)?.[1])
    result.artifactWorkRef = { title: match[1], workId: match[2] }
    if (contentVersion) result.artifactWorkRef.contentVersion = contentVersion
  }
  if (toolName?.endsWith('update_work') && content.startsWith('Updated "')) {
    result.workUpdateSucceeded = true
    const version = Number(/New content_version: (\d+)/.exec(content)?.[1])
    if (version > 0) result.workContentVersion = version
  }
  return result
}

export function isSubagentTool(message: Pick<SessionLoadMessage, 'isSubagent' | 'toolName'>): boolean {
  if (message.isSubagent) return true
  const name = message.toolName?.slice(message.toolName.lastIndexOf('.') + 1)
  return name === 'Task' || name === 'Agent' || name === 'spawnAgent'
    || name === 'claude_subagent' || name === 'codex_subagent'
}

/** The exchanges a session-starting or send_session result opened, read
 *  with the one codec the host writes them with. */
function agentConversationProjection(
  toolName: string | undefined,
  content: string,
): AgentConversationProjection {
  const starts = isSessionStartTool(toolName)
  if (!starts && orchestrationToolOf(toolName) !== 'send_session') return {}
  // A created session's card needs the session the tool started; a prompt names it in its input.
  const tags = parseExchangeTags(content).filter((tag) => !starts || tag.sessionId)
  if (!tags.length) return {}
  const items = parseOrchestrationItems(content) ?? []
  return { agentConversationResults: tags.map((tag) => {
    const result: AgentConversationResultProjection = {}
    if (tag.sessionId) result.sessionId = tag.sessionId
    if (tag.messageId) result.messageId = tag.messageId
    if (tag.provider) result.provider = tag.provider
    if (tag.serverId) result.serverId = tag.serverId
    if (tag.item !== undefined) result.item = tag.item
    // A call that waited may carry the exchange's report: no report turn follows.
    const report = items.find((item) => item.type === 'report' && item.report.messageId === tag.messageId)
    if (report?.type === 'report') result.report = report.report
    // Or the notice that ended the wait: no notice turn follows either.
    const notice = items.find((item) => item.type === 'notice' && item.notice.messageId === tag.messageId)
    if (notice?.type === 'notice') result.notice = notice.notice
    return result
  }) }
}

function utf8Head(content: string): string {
  const bytes = new TextEncoder().encode(content)
  if (bytes.byteLength <= ERROR_HEAD_MAX_BYTES) return content
  return new TextDecoder().decode(bytes.subarray(0, ERROR_HEAD_MAX_BYTES), { stream: true })
}
