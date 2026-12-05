import { fromJsonSchema, ProtocolError, type CallToolResult, type CompatibilityCallToolResult, type ContentBlock } from '@modelcontextprotocol/client'
import { MAX_ATTACHMENT_UPLOAD_BYTES } from '@solus/contracts/rpc'
import { agentReadablePath } from '../data/assets/attachment-store'
import { audioAssetExtension, rasterImageMimeOf, writeAssetBytes } from '../data/assets/assets'
import { storedAssetPath } from '../data/assets/asset-paths'
import { MAX_TOOL_RESULT_IMAGES } from '../data/assets/transcript-images'
import { audioLine, formatByteSize, leftOutLine } from '../data/assets/tool-result-media'
import { downscalePng } from '../execution/agents/tools/bounded-png'
import {
  MAX_AGENT_TOOL_IMAGE_BYTES,
  MAX_AGENT_TOOL_IMAGE_EDGE,
  type AgentToolImage,
  type AgentToolImageType,
  type AgentToolResult,
} from '../execution/agents/tools/agent-tool'
import type { UpstreamTool } from './gateway'


export const MAX_RESULT_IMAGE_TOTAL_BYTES = 10 * 1024 * 1024
export const MAX_RESULT_FILE_BYTES = MAX_ATTACHMENT_UPLOAD_BYTES
export const MAX_RESULT_FILES = 8
export const MAX_RESULT_FILE_TOTAL_BYTES = 25 * 1024 * 1024
export const MAX_RESULT_TEXT_CHARS = 200_000

const AGENT_IMAGE_TYPES: readonly AgentToolImageType[] = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
const RASTER_EXTENSION = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' } satisfies Record<AgentToolImageType, string>
const FILE_EXTENSION = new Map([
  ['application/pdf', 'pdf'],
  ['application/json', 'json'],
  ['application/zip', 'zip'],
  ['image/svg+xml', 'svg'],
  ['text/plain', 'txt'],
  ['text/markdown', 'md'],
  ['text/csv', 'csv'],
])

export interface ResultContentOptions {
  tool: string
  outputSchema?: UpstreamTool['outputSchema']
  assetsDir?: string
  resourceServer?: string
}

type McpCallResult = CallToolResult | CompatibilityCallToolResult
type StructuredContent = CallToolResult['structuredContent']

export async function agentResultOf(result: McpCallResult, options: ResultContentOptions): Promise<AgentToolResult> {
  if (!('content' in result) || !Array.isArray(result.content)) return { ok: true, text: JSON.stringify(result.toolResult, null, 2) ?? '' }
  const isError = result.isError === true
  if (options.outputSchema && !isError) {
    const refusal = structuredContentRefusal(options.tool, options.outputSchema, result.structuredContent)
    if (refusal) return refusal
  }
  const mapping = new ContentMapping(options.assetsDir, options.resourceServer)
  for (const part of result.content) await mapping.add(part)
  if (result.structuredContent !== undefined) mapping.addStructured(result.structuredContent)
  return mapping.result(!isError)
}

function structuredContentRefusal(tool: string, outputSchema: NonNullable<UpstreamTool['outputSchema']>, value: StructuredContent): AgentToolResult | null {
  if (value === undefined) return outputSchemaMismatch(tool, 'it returned no structured content')
  try {
    const checked = fromJsonSchema(outputSchema)['~standard'].validate(value)
    if ('then' in checked || !checked.issues) return null
    return outputSchemaMismatch(tool, checked.issues.slice(0, 5).map((issue) => issue.message).join('; '))
  } catch (error) {
    return outputSchemaMismatch(tool, `its output schema could not be read (${error instanceof Error ? error.message : String(error)})`)
  }
}

function outputSchemaMismatch(tool: string, detail: string): AgentToolResult {
  return { ok: false, text: `\`${tool}\` returned data that does not match its output schema: ${detail.slice(0, 500)}` }
}

export function outputSchemaRefusal(tool: string, error: ProtocolError): AgentToolResult | null {
  const message = error.message
  if (message.includes('has an output schema but did not return structured content')) return outputSchemaMismatch(tool, 'it returned no structured content')
  const detail = /(?:does not match the tool's output schema|Failed to validate structured content): ?(.*)$/s.exec(message)
  return detail ? outputSchemaMismatch(tool, detail[1]) : null
}

function base64Limit(bytes: number): number {
  return Math.ceil(bytes / 3) * 4
}

class ContentMapping {
  private readonly texts: string[] = []
  private readonly images: AgentToolImage[] = []
  private imageBytes = 0
  private imageCount = 0
  private audioCount = 0
  private files = 0
  private fileBytes = 0

  constructor(private readonly assetsDir: string | undefined, private readonly resourceServer: string | undefined) {}

  async add(part: ContentBlock): Promise<void> {
    if (part.type === 'text') this.texts.push(part.text)
    else if (part.type === 'image') await this.addImage(`image ${++this.imageCount}`, typeOf(part.mimeType), part.data)
    else if (part.type === 'audio') await this.addAudio(`audio ${++this.audioCount}`, typeOf(part.mimeType), part.data)
    else if (part.type === 'resource_link') {
      const type = part.mimeType ? ` (${part.mimeType})` : ''
      const read = this.resourceServer ? ` Read it with \`read_integration_resource\`, server \`${this.resourceServer}\`.` : ''
      this.texts.push(`Resource link: ${part.title ?? part.name} <${part.uri}>${type}${read}`)
    } else if (part.type === 'resource') {
      const resource = part.resource
      if ('text' in resource) this.texts.push(`Resource ${resource.uri}:\n${resource.text}`)
      else await this.addBlob(oneLine(resource.uri), typeOf(resource.mimeType), resource.blob)
    } else {
      const type = (part as { type: string }).type
      this.texts.push(leftOutLine(`a part of type ${oneLine(String(type)).slice(0, 40)}. Solus does not read this content type.`))
    }
  }

  addStructured(value: StructuredContent): void {
    const json = JSON.stringify(value)
    if (this.texts.some((text) => sameJson(text, json))) return
    this.texts.push(JSON.stringify(value, null, 2))
  }

  result(ok: boolean): AgentToolResult {
    let text = this.texts.join('\n\n')
    if (text.length > MAX_RESULT_TEXT_CHARS) {
      const cut = text.length - MAX_RESULT_TEXT_CHARS
      text = `${text.slice(0, MAX_RESULT_TEXT_CHARS)}\n\n${leftOutLine(`the last ${cut.toLocaleString('en-US')} characters of text. A result sends at most ${MAX_RESULT_TEXT_CHARS.toLocaleString('en-US')} characters.`)}`
    }
    const mapped: AgentToolResult = { ok, text }
    if (this.images.length) mapped.images = this.images
    return mapped
  }

  private async addImage(label: string, mimeType: string, data: string): Promise<void> {
    const imageType = agentImageType(mimeType)
    if (!imageType) return this.saveLeftOut(label, mimeType, data, 'is not a type the agent can see (PNG, JPEG, WebP, or GIF)')
    if (data.length > base64Limit(MAX_RESULT_FILE_BYTES)) return this.tooLarge(label, mimeType)
    let bytes: Buffer = Buffer.from(data, 'base64')
    if (rasterImageMimeOf(bytes) !== imageType) {
      this.texts.push(leftOutLine(`${label} (${mimeType}). Its bytes are not that image type.`))
      return
    }
    if (imageType === 'image/png') {
      try {
        bytes = await downscalePng(bytes, MAX_AGENT_TOOL_IMAGE_EDGE)
      } catch {
        this.texts.push(leftOutLine(`${label} (image/png). It does not decode as a PNG.`))
        return
      }
    }
    let limit: string | null = null
    if (this.images.length >= MAX_TOOL_RESULT_IMAGES) limit = `A result sends at most ${MAX_TOOL_RESULT_IMAGES} images`
    else if (bytes.length > MAX_AGENT_TOOL_IMAGE_BYTES) limit = `An image sent to the agent may be at most ${formatByteSize(MAX_AGENT_TOOL_IMAGE_BYTES)}`
    else if (this.imageBytes + bytes.length > MAX_RESULT_IMAGE_TOTAL_BYTES) limit = `The images of one result may be at most ${formatByteSize(MAX_RESULT_IMAGE_TOTAL_BYTES)} together`
    if (limit) return this.saveFile(label, mimeType, bytes, RASTER_EXTENSION[imageType], limit)
    this.imageBytes += bytes.length
    this.images.push({ mimeType: imageType, data: bytes.toString('base64') })
  }

  private async addAudio(label: string, mimeType: string, data: string): Promise<void> {
    if (data.length > base64Limit(MAX_RESULT_FILE_BYTES)) return this.tooLarge(label, mimeType)
    const bytes = Buffer.from(data, 'base64')
    const extension = audioAssetExtension(mimeType, bytes)
    if (!extension) return this.saveFile(label, mimeType, bytes, 'bin', 'It is not an audio type Solus plays, or its bytes are not that type')
    const path = await this.store(label, mimeType, bytes, extension)
    if (path) this.texts.push(audioLine(mimeType, bytes.length, path))
  }

  private async addBlob(uri: string, mimeType: string, data: string): Promise<void> {
    if (mimeType.startsWith('image/')) return this.addImage(`resource ${uri}`, mimeType, data)
    if (mimeType.startsWith('audio/')) return this.addAudio(`resource ${uri}`, mimeType, data)
    if (data.length > base64Limit(MAX_RESULT_FILE_BYTES)) return this.tooLarge(`resource ${uri}`, mimeType)
    const bytes = Buffer.from(data, 'base64')
    const path = await this.store(`resource ${uri}`, mimeType, bytes, FILE_EXTENSION.get(mimeType) ?? 'bin')
    if (path) this.texts.push(`Resource ${uri} (${mimeType}, ${formatByteSize(bytes.length)}) saved at ${path}`)
  }

  private async saveLeftOut(label: string, mimeType: string, data: string, reason: string): Promise<void> {
    if (data.length > base64Limit(MAX_RESULT_FILE_BYTES)) return this.tooLarge(label, mimeType)
    await this.saveFile(label, mimeType, Buffer.from(data, 'base64'), FILE_EXTENSION.get(mimeType) ?? 'bin', `It ${reason}`)
  }

  private async saveFile(label: string, mimeType: string, bytes: Buffer, extension: string, reason: string): Promise<void> {
    const path = await this.store(label, mimeType, bytes, extension)
    if (path) this.texts.push(leftOutLine(`${label} (${mimeType}, ${formatByteSize(bytes.length)}). ${reason}. Saved at ${path}`))
  }

  private tooLarge(label: string, mimeType: string): void {
    this.texts.push(leftOutLine(`${label} (${mimeType}). A saved file may be at most ${formatByteSize(MAX_RESULT_FILE_BYTES)}.`))
  }

  private async store(label: string, mimeType: string, bytes: Buffer, extension: string): Promise<string | null> {
    let limit: string | null = null
    if (bytes.length > MAX_RESULT_FILE_BYTES) limit = `A saved file may be at most ${formatByteSize(MAX_RESULT_FILE_BYTES)}`
    else if (this.files >= MAX_RESULT_FILES) limit = `A result saves at most ${MAX_RESULT_FILES} files`
    else if (this.fileBytes + bytes.length > MAX_RESULT_FILE_TOTAL_BYTES) limit = `The saved files of one result may be at most ${formatByteSize(MAX_RESULT_FILE_TOTAL_BYTES)} together`
    if (limit) {
      this.texts.push(leftOutLine(`${label} (${mimeType}, ${formatByteSize(bytes.length)}). ${limit}.`))
      return null
    }
    this.files++
    this.fileBytes += bytes.length
    try {
      const stored = await writeAssetBytes(bytes, extension, { assetsDir: this.assetsDir })
      return await agentReadablePath(storedAssetPath(stored.id, this.assetsDir))
    } catch (error) {
      this.texts.push(leftOutLine(`${label} (${mimeType}, ${formatByteSize(bytes.length)}). The host could not save it: ${error instanceof Error ? oneLine(error.message) : 'unknown error'}.`))
      return null
    }
  }
}

function typeOf(declared: string | undefined): string {
  const type = (declared ?? '').toLowerCase().split(';', 1)[0].trim()
  return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/.test(type) ? type : 'application/octet-stream'
}

function oneLine(value: string): string {
  const line = value.replace(/\s+/g, ' ').trim()
  return line.length > 120 ? `${line.slice(0, 119)}…` : line
}

function agentImageType(mimeType: string): AgentToolImageType | null {
  return AGENT_IMAGE_TYPES.find((type) => type === mimeType) ?? null
}

function sameJson(text: string, json: string): boolean {
  try {
    return JSON.stringify(JSON.parse(text)) === json
  } catch {
    return false
  }
}
