import { SaxesParser } from 'saxes'
import { z } from 'zod'

export type NotebookOutput =
  | { kind: 'text'; text: string; isError: boolean }
  | { kind: 'image'; src: string; alt: string }

export interface NotebookCell {
  kind: 'markdown' | 'code' | 'raw'
  source: string
  executionCount: number | null
  outputs: NotebookOutput[]
}

const MAX_IMAGE_BYTES = 4 * 1024 * 1024
const MAX_SVG_NODES = 100_000
const MAX_JSON_CHARS = 100_000
// IPython saves this text beside a value that has no text form of its own. GeoJSON leaves out `core`.
const IPYTHON_PLACEHOLDER = /^<IPython\.(core\.)?display\.(JSON|GeoJSON|Latex|Math) object>$/
const SVG_NS = 'http://www.w3.org/2000/svg'
const RASTER_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const
// Jupyter colours tracebacks with ANSI escapes; the preview shows them plain.
// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g

/**
 * A saved SVG draws only when it parses as XML with an SVG root. The preview
 * shows it in <img>, where the browser runs no script and loads no other file.
 */
export function isDrawableSvg(svg: string): boolean {
  if (!svg.trim() || svg.length > MAX_IMAGE_BYTES) return false
  let nodes = 0
  let rootIsSvg: boolean | null = null
  const parser = new SaxesParser({ xmlns: true })
  parser.on('opentag', (tag) => {
    if (++nodes > MAX_SVG_NODES) throw new Error('svg-too-large')
    rootIsSvg ??= tag.local === 'svg' && tag.uri === SVG_NS
  })
  parser.on('error', (cause) => {
    throw cause
  })
  try {
    parser.write(svg).close()
  } catch {
    return false
  }
  return rootIsSvg === true
}

// nbformat stores multiline strings as a string or an array of lines.
const multiline = z.union([z.string(), z.array(z.string())]).transform((value) => (Array.isArray(value) ? value.join('') : value))

const jsonText = z.unknown().transform((value) => {
  try {
    const text = JSON.stringify(value, null, 2)
    return text.length > MAX_JSON_CHARS
      ? `${text.slice(0, MAX_JSON_CHARS)}\n… (cut short; select Source to see all of it)`
      : text
  } catch {
    return undefined
  }
})

const mimeBundle = z.object({
  'text/plain': multiline.optional(),
  'image/png': multiline.optional(),
  'image/jpeg': multiline.optional(),
  'image/gif': multiline.optional(),
  'image/webp': multiline.optional(),
  'image/svg+xml': multiline.optional(),
  'text/latex': multiline.optional(),
  'application/json': jsonText.optional(),
  'application/geo+json': jsonText.optional(),
})

const outputSchema = z.discriminatedUnion('output_type', [
  z.object({ output_type: z.literal('stream'), name: z.string().optional(), text: multiline }),
  z.object({
    output_type: z.literal('error'),
    ename: z.string().catch('Error'),
    evalue: z.string().catch(''),
    traceback: z.array(z.string()).optional(),
  }),
  z.object({ output_type: z.enum(['display_data', 'execute_result']), data: mimeBundle }),
])

const cellSchema = z.object({
  cell_type: z.string(),
  source: multiline.catch(''),
  execution_count: z.number().nullable().catch(null),
  outputs: z.array(z.unknown()).catch([]),
})

const languageInfo = z.object({ name: z.string() }).optional().catch(undefined)
const kernelSpec = z.object({ language: z.string() }).optional().catch(undefined)
const notebookSchema = z.object({
  cells: z.array(z.unknown()),
  metadata: z.object({ language_info: languageInfo, kernelspec: kernelSpec }).optional().catch(undefined),
})

function textOutput(data: z.infer<typeof mimeBundle>): string | null {
  const plain = data['text/plain']
  if (plain?.trim() && !IPYTHON_PLACEHOLDER.test(plain.trim())) return plain
  return data['application/geo+json'] ?? data['application/json'] ?? (data['text/latex'] || plain || null)
}

function displayOutput(data: z.infer<typeof mimeBundle>): NotebookOutput | null {
  const label = data['text/plain']
  for (const type of RASTER_TYPES) {
    const base64 = data[type]?.replace(/\s+/g, '')
    if (base64 && base64.length <= (MAX_IMAGE_BYTES * 4) / 3) {
      return { kind: 'image', src: `data:${type};base64,${base64}`, alt: label ?? 'Output image' }
    }
  }
  const svg = data['image/svg+xml']
  if (svg && isDrawableSvg(svg)) {
    return { kind: 'image', src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, alt: label ?? 'Output image' }
  }
  const text = textOutput(data)
  return text ? { kind: 'text', text, isError: false } : null
}

function cellOutput(output: z.infer<typeof outputSchema>): NotebookOutput | null {
  switch (output.output_type) {
    case 'stream':
      return output.text ? { kind: 'text', text: output.text, isError: output.name === 'stderr' } : null
    case 'error': {
      const text = output.traceback?.join('\n') ?? `${output.ename}: ${output.evalue}`
      return { kind: 'text', text: text.replace(ANSI_ESCAPE, ''), isError: true }
    }
    default:
      return displayOutput(output.data)
  }
}

function notebookCell(cell: z.infer<typeof cellSchema>): NotebookCell {
  const outputs: NotebookOutput[] = []
  for (const raw of cell.outputs) {
    const parsed = outputSchema.safeParse(raw)
    const output = parsed.success ? cellOutput(parsed.data) : null
    if (output) outputs.push(output)
  }
  return {
    kind: cell.cell_type === 'markdown' || cell.cell_type === 'code' ? cell.cell_type : 'raw',
    source: cell.source,
    executionCount: cell.execution_count,
    outputs,
  }
}

/** Reads an .ipynb file (nbformat 4); null when it is not a notebook. */
export function parseNotebook(contents: string) {
  let parsed
  try {
    parsed = notebookSchema.safeParse(JSON.parse(contents))
  } catch {
    return null
  }
  if (!parsed.success) return null
  const cells = parsed.data.cells.flatMap((raw) => {
    const cell = cellSchema.safeParse(raw)
    return cell.success ? [notebookCell(cell.data)] : []
  })
  const metadata = parsed.data.metadata
  return { cells, language: metadata?.language_info?.name ?? metadata?.kernelspec?.language }
}
