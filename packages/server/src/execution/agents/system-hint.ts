export interface SystemPromptOptions {
  extraInstructions?: string
  modelInstructions?: string
}

function userInstructionBlock(title: string, body: string): string | null {
  const trimmed = body.trim()
  if (!trimmed) return null
  return `${title}\n${trimmed}`
}

export function buildSystemPrompt(opts: SystemPromptOptions): string {
  const parts: string[] = []
  const extra = userInstructionBlock('User extra instructions:', opts.extraInstructions ?? '')
  if (extra) parts.push(extra)
  const modelExtra = userInstructionBlock('Model-specific instructions:', opts.modelInstructions ?? '')
  if (modelExtra) parts.push(modelExtra)
  return parts.join('\n\n')
}
