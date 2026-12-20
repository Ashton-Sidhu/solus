import { readFile } from 'fs/promises'
import { z } from 'zod'
import type { PromptFileAttachment } from './prompt-file-refs'

const MAX_NOTEBOOK_BYTES = 10 * 1024 * 1024
const MAX_VALUE_CHARS = 2000
const MAX_CONTEXT_CHARS = 8000
const IPYTHON_JSON_PLACEHOLDER = '<IPython.core.display.JSON object>'

const notebookSchema = z.object({
  cells: z.array(z.object({ outputs: z.array(z.unknown()).optional() })),
})

const displayOutputSchema = z.object({
  output_type: z.enum(['display_data', 'execute_result', 'update_display_data']),
  data: z.object({
    'text/plain': z.union([z.string(), z.array(z.string())]).optional(),
    'application/json': z.unknown(),
  }),
})

type DisplayData = z.infer<typeof displayOutputSchema>['data']

function hasMeaningfulPlainText(data: DisplayData): boolean {
  const plain = data['text/plain']
  const text = (Array.isArray(plain) ? plain.join('') : plain ?? '').trim()
  return text !== '' && text !== IPYTHON_JSON_PLACEHOLDER
}

function jsonDisplayValue(data: DisplayData): string | null {
  if (!('application/json' in data) || hasMeaningfulPlainText(data)) return null
  try {
    const text = JSON.stringify(data['application/json'])
    return text.length > MAX_VALUE_CHARS ? `${text.slice(0, MAX_VALUE_CHARS)}… (truncated)` : text
  } catch {
    return null
  }
}

function notebookJsonLines(source: string): string[] {
  const notebook = notebookSchema.safeParse(JSON.parse(source))
  if (!notebook.success) return []
  const lines: string[] = []
  notebook.data.cells.forEach((cell, cellIndex) => {
    cell.outputs?.forEach((output, outputIndex) => {
      const parsed = displayOutputSchema.safeParse(output)
      const value = parsed.success ? jsonDisplayValue(parsed.data.data) : null
      if (value !== null) lines.push(`Cell ${cellIndex + 1}, output ${outputIndex + 1}: ${value}`)
    })
  })
  return lines
}

async function notebookBlock(file: PromptFileAttachment): Promise<string | null> {
  if (!file.name.toLowerCase().endsWith('.ipynb') || file.size > MAX_NOTEBOOK_BYTES) return null
  try {
    const lines = notebookJsonLines(await readFile(file.path, 'utf8'))
    if (!lines.length) return null
    return [
      `[Referenced Notebook: ${file.name}]`,
      'JSON display outputs that have no text/plain value, or only the IPython placeholder:',
      ...lines,
    ].join('\n')
  } catch {
    return null
  }
}

export async function withNotebookJsonOutputs(prompt: string, files: readonly PromptFileAttachment[] | undefined): Promise<string> {
  const blocks = (await Promise.all((files ?? []).map(notebookBlock))).filter((block) => block !== null)
  if (!blocks.length) return prompt
  let context = blocks.join('\n\n')
  if (context.length > MAX_CONTEXT_CHARS) context = `${context.slice(0, MAX_CONTEXT_CHARS)}\n… (more notebook JSON outputs were left out; read the attached notebook for all of them)`
  return `${prompt}\n\n${context}`
}
