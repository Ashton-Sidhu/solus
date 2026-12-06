import type { Message } from '@solus/contracts/types'

function toolTraceStatus(tool: Message): 'Running' | 'Failed' | 'Completed' {
  if (tool.toolStatus === 'running') return 'Running'
  if (tool.toolStatus === 'error') return 'Failed'
  return 'Completed'
}

export function subagentTranscriptText(messages: Message[]): string {
  return messages
    .map((message) => {
      if (message.thoughts?.length) return `Thought:\n${message.thoughts.join('\n')}`
      if (message.role !== 'tool') return message.content

      const lines = [`Tool: ${message.toolName || 'Tool'}`, `Status: ${toolTraceStatus(message)}`]
      if (message.toolId) lines.push(`Call ID: ${message.toolId}`)
      if (message.toolInput) lines.push(`Input:\n${message.toolInput}`)
      if (message.contentBytes !== undefined) {
        lines.push(`${toolTraceStatus(message) === 'Failed' ? 'Error' : 'Output'}: (${formatBytes(message.contentBytes)}, not shipped)`)
      }
      return lines.join('\n')
    })
    .filter(Boolean)
    .join('\n\n')
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  return `${Math.round(bytes / 102.4) / 10} KB`
}
