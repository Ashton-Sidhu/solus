import { backgroundCommandWake } from '@solus/client-core/background-command-wake'
import { isAgentNotice } from '@solus/client-core/conversation-notices'
import { stripSessionReferenceContext } from '@solus/contracts/injected-context'
import type { WireSessionLoadMessage } from '@solus/contracts/session-history'
import { planKey } from '@solus/contracts/types'
import { isArtifactRenderTool } from '@solus/contracts/agent-tools'
import { z } from 'zod'
import type { AgentCards } from './agent-cards'
import { artifactFromHistory } from './artifacts'
import { promptImageAttachments, splitAttachedFiles } from './message-attachments'
import type { ToolItem } from './tool-item'
import { activityItem, type TranscriptItem } from './transcript-item'

export function subagentFromToolName(toolName: string): string | null {
  if (toolName === 'Task' || toolName === 'Agent') return 'claude'
  if (toolName === 'mcp__solus__codex_subagent') return 'codex'
  if (toolName.slice(toolName.lastIndexOf('.') + 1) === 'claude_subagent') return 'claude'
  return null
}

export function fromHistoryRow(row: WireSessionLoadMessage, id: string, sessionId: string, agents: AgentCards): TranscriptItem | null {
  const { timestamp, turnItem, sourceSessionId } = row
  const content = turnItem && 'text' in turnItem ? turnItem.text : row.content
  if (row.activity) return activityItem(row.activity)
  if (row.compaction) return { kind: 'compaction', id, timestamp, compaction: row.compaction }
  if (row.questionAnswer && row.role !== 'tool') return { kind: 'answer', id, timestamp, answer: row.questionAnswer }
  if (row.role === 'reasoning') return content.trim() ? { kind: 'thought', id, timestamp, text: content.trim() } : null
  if (row.role === 'system' || (row.role === 'user' && isAgentNotice(content)))
    return content.trim() ? { kind: 'notice', id, timestamp, text: content, tone: content.startsWith('Error:') ? 'error' : 'info' } : null
  if (row.role === 'user') return historyPrompt(row, id, content, agents)
  if (row.role === 'assistant' && content.trim()) return {
    kind: 'assistant', id, timestamp, sourceSessionId, text: content, forkPointId: row.forkPointId,
    replyHtmlLayout: row.replyHtmlLayout, replyImageSizes: row.replyImageSizes,
  }
  if (row.role === 'tool') return historyTool(row, id)
  if (row.role === 'plan') return historyPlan(row, id, sessionId)
  return null
}

function historyPlan(row: WireSessionLoadMessage, id: string, sessionId: string): TranscriptItem | null {
  const { timestamp } = row
  if (row.planContent?.trim()) {
    const planToolUseId = row.planToolUseId ?? id
    return {
      kind: 'plan', id, timestamp, planToolUseId, planId: planKey(sessionId, planToolUseId),
      content: row.planContent, filePath: row.planFilePath ?? null, questionId: null, options: [], decision: 'earlier',
    }
  }
  return null
}

function historyPrompt(row: WireSessionLoadMessage, id: string, content: string, agents: AgentCards): TranscriptItem {
  const { timestamp, sourceSessionId } = row
  const backgroundCommand = row.attachedFilePaths ? null : backgroundCommandWake(content)
  const sources = !row.attachedFilePaths && !backgroundCommand ? agents.applyUserRow(content, timestamp) : null
  if (sources) return { kind: 'relay', id, sources, joinsTurn: agents.joinsTurn(sources), timestamp }
  agents.closeTurn()
  const { text, files } = splitAttachedFiles(row.attachedFilePaths ? content : stripSessionReferenceContext(content), row.attachedFilePaths)
  return {
    kind: 'user', id, timestamp, sourceSessionId, sender: row.sender, author: row.author, suggestedBy: row.suggestedBy,
    text, delivery: 'sent', error: null, attachments: [...promptImageAttachments(row.imageAttachments, row.imageAttachmentRefs), ...files],
    ...(backgroundCommand && { backgroundCommand }),
  }
}

function historyTool(row: WireSessionLoadMessage, id: string): ToolItem | null {
  if (!row.toolId && !row.toolName) return null
  const { timestamp, turnItem } = row
  const toolName = row.toolName ?? 'Tool'
  return {
    kind: 'tool', id, timestamp, toolId: row.toolId ?? id, toolName, status: row.toolStatus ?? 'completed',
    input: row.toolInput ?? (turnItem?.type === 'dynamic_tool' && turnItem.input !== null ? JSON.stringify(turnItem.input) : null),
    deferredWork: row.deferredWork, completedAt: row.deferredWork?.completedAt,
    toolInputKey: row.toolInputKey, viewedImagePath: row.viewedImagePath,
    errorHead: row.errorHead ?? null, childCount: 0,
    subagent: row.isSubagent ? row.subagentType ?? 'agent' : subagentFromToolName(toolName),
    report: row.report ?? null, images: row.toolImages, audio: row.toolAudio, leftOut: row.toolLeftOut,
    secretOutcomes: row.secretOutcomes, questionAnswer: row.questionAnswer, questionResult: row.questionResult,
  }
}

const cardInput = z.object({
  action: z.string().optional(), automation_id: z.string().optional(), name: z.string().optional(),
  work_id: z.string().optional(), title: z.string().optional(), doc_type: z.string().optional(),
  html: z.string().optional(), content: z.string().optional(), preview: z.boolean().optional(), path: z.string().optional(), kind: z.string().optional(),
})

function isWriteAction(action?: string): boolean {
  return action === 'create' || action === 'update'
}

function automationTool(name: string): boolean {
  return name.endsWith('manage_automations') || name.endsWith('create_automation') || name.endsWith('update_automation')
}

function cardFields(input: string | null) {
  try { return cardInput.parse(JSON.parse(input ?? '{}')) } catch { return cardInput.parse({}) }
}

export function historyToolCard(tool: ToolItem, result: WireSessionLoadMessage): TranscriptItem | null {
  const { toolName, timestamp } = tool
  if (tool.status === 'error' || result.status === 'error') return null
  if (tool.status === 'running' && result.role !== 'tool_result') return null
  const render = isArtifactRenderTool(toolName)
  const update = toolName.endsWith('update_work')
  const create = toolName.endsWith('create_work')
  if (!render && !update && !create && !automationTool(toolName) && toolName !== 'ImageGeneration') return null
  const input = cardFields(tool.input)
  const id = `card:${tool.id}`
  if (input.preview) return null
  if (render || toolName === 'ImageGeneration' || (update && result.artifactWorkRef))
    return historyRender(id, tool, input, result)
  if (create || update) return historyDocument(id, timestamp, input, result, update)
  if (toolName.endsWith('manage_automations') && !isWriteAction(input.action)) return null
  return { kind: 'automation', id, timestamp, name: input.name || 'Automation', automationId: input.automation_id }
}

function historyDocument(id: string, timestamp: number | undefined, input: z.infer<typeof cardInput>,
  result: WireSessionLoadMessage, update: boolean): TranscriptItem | null {
  if (update && (!result.workUpdateSucceeded || result.artifactWorkRef || !input.work_id)) return null
  return {
    kind: 'document', id, timestamp, title: input.title || 'Untitled', workId: input.work_id || '', workType: input.doc_type === 'slides' ? 'slides' : 'doc',
    contentVersion: update ? result.workContentVersion : 1, content: input.content,
  }
}

function historyRender(id: string, tool: ToolItem, input: z.infer<typeof cardInput>, result: WireSessionLoadMessage): TranscriptItem | null {
  const { toolName, timestamp } = tool
  const artifact = artifactFromHistory(toolName, result)
  if (artifact) return { kind: 'artifact', id, timestamp, ...artifact }
  if (isArtifactRenderTool(toolName) && input.html && input.kind !== 'image')
    return { kind: 'inline_html', id, timestamp, html: input.html, title: input.title || 'Artifact' }
  return input.path && (toolName === 'ImageGeneration' || input.kind === 'image') ? { kind: 'image', id, timestamp, path: input.path } : null
}
