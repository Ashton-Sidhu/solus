import type { Message, ToolResultAudio, ToolResultImage } from '@solus/contracts/types'
import { toolServerName } from './mcp-tool-label'

export type ToolOutputPlace = 'strip' | 'tool-detail' | 'outside-fold'

export const TOOL_CALL_FACTS = ['toolName', 'toolId', 'toolInput', 'toolStatus', 'toolCompletedAt'] as const

export type ToolOutputField = Exclude<Extract<keyof Message, `tool${string}`>, (typeof TOOL_CALL_FACTS)[number]> | 'errorHead'

export const TOOL_OUTPUT_PLACES = {
  toolImages: 'tool-detail',
  toolAudio: 'strip',
  toolLeftOut: 'strip',
  toolProgress: 'outside-fold',
  errorHead: 'outside-fold',
} as const satisfies Record<ToolOutputField, ToolOutputPlace>

export interface ToolCallOutputs {
  readonly id: string
  readonly toolName?: string
  readonly toolInput?: string | null
  readonly toolStatus?: 'running' | 'completed' | 'error'
  readonly toolImages?: readonly ToolResultImage[]
  readonly toolAudio?: readonly ToolResultAudio[]
  readonly toolLeftOut?: readonly string[]
}

export type ToolStripChip =
  | { readonly kind: 'audio'; readonly key: string; readonly toolId: string; readonly server: string; readonly format: string }
  | { readonly kind: 'left-out'; readonly key: string; readonly toolId: string; readonly count: number }

type FieldsIn<Place extends ToolOutputPlace> = {
  [Field in ToolOutputField]: (typeof TOOL_OUTPUT_PLACES)[Field] extends Place ? Field : never
}[ToolOutputField]

const STRIP_ITEMS: { readonly [Field in FieldsIn<'strip'>]: (tool: ToolCallOutputs) => ToolStripChip[] } = {
  toolAudio: (tool) =>
    (tool.toolAudio ?? []).map((audio) => ({
      kind: 'audio',
      key: `audio:${tool.id}:${audio.assetId}`,
      toolId: tool.id,
      server: toolServerName(tool.toolName ?? '', tool.toolInput) ?? 'Audio',
      format: audioFormat(audio),
    })),
  toolLeftOut: (tool) =>
    tool.toolLeftOut?.length ? [{ kind: 'left-out', key: `left-out:${tool.id}`, toolId: tool.id, count: tool.toolLeftOut.length }] : [],
}

export function audioFormat(audio: ToolResultAudio): string {
  return audio.assetId.slice(audio.assetId.lastIndexOf('.') + 1).toUpperCase()
}

export interface OpenLineAudio {
  readonly audio: ToolResultAudio
  readonly label: string
}

export function openLineAudio(tool: ToolCallOutputs): OpenLineAudio[] {
  if (tool.toolStatus === 'running') return []
  return (tool.toolAudio ?? []).map((audio, index) => ({ audio, label: `Audio ${index + 1} · ${audioFormat(audio)}` }))
}

export function openLineLeftOut(tool: ToolCallOutputs): readonly string[] {
  return tool.toolStatus === 'running' ? [] : tool.toolLeftOut ?? []
}

export interface ToolStrip {
  readonly chips: readonly ToolStripChip[]
}

export const EMPTY_TOOL_STRIP: ToolStrip = { chips: [] }

const STRIP_FIELDS = Object.keys(STRIP_ITEMS) as FieldsIn<'strip'>[]

export function toolStrip(tools: readonly ToolCallOutputs[]): ToolStrip {
  const chips = tools.flatMap((tool) =>
    tool.toolStatus === 'running' ? [] : STRIP_FIELDS.flatMap((field) => STRIP_ITEMS[field](tool)),
  )
  return chips.length > 0 ? { chips } : EMPTY_TOOL_STRIP
}

export function hasToolStrip(strip: ToolStrip): boolean {
  return strip.chips.length > 0
}
