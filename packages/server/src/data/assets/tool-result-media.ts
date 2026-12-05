import { hostPathBaseName } from '@solus/contracts/host-path'
import type { ToolResultAudio } from '@solus/contracts/types'
import { ASSET_ID } from './asset-paths'
import { audioAssetMime } from './assets'


export const MAX_TOOL_RESULT_AUDIO = 8
export const MAX_TOOL_RESULT_LEFT_OUT = 8
const MAX_LEFT_OUT_LENGTH = 600

const AUDIO_LINE = /^\[Audio: [^,\]\n]+, [^,\]\n]+, saved at ([^\]\n]+)\]$/gm
const LEFT_OUT_LINE = /^\[Left out: ([^\n]+)\]$/gm

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`
}

export function audioLine(mimeType: string, bytes: number, hostPath: string): string {
  return `[Audio: ${mimeType}, ${formatByteSize(bytes)}, saved at ${hostPath}]`
}

export function leftOutLine(reason: string): string {
  return `[Left out: ${reason}]`
}

export interface ToolResultMedia {
  toolAudio?: ToolResultAudio[]
  toolLeftOut?: string[]
}

export function toolResultMedia(text: string): ToolResultMedia {
  const media: ToolResultMedia = {}
  if (text.includes('[Audio: ')) {
    const audio = new Map<string, ToolResultAudio>()
    for (const match of text.matchAll(AUDIO_LINE)) {
      if (audio.size >= MAX_TOOL_RESULT_AUDIO) break
      const assetId = hostPathBaseName(match[1].trim())
      const mimeType = ASSET_ID.test(assetId) ? audioAssetMime(assetId) : null
      if (mimeType) audio.set(assetId, { assetId, mimeType })
    }
    if (audio.size) media.toolAudio = [...audio.values()]
  }
  if (text.includes('[Left out: ')) {
    const notes: string[] = []
    for (const match of text.matchAll(LEFT_OUT_LINE)) {
      if (notes.length >= MAX_TOOL_RESULT_LEFT_OUT) break
      if (match[1].length <= MAX_LEFT_OUT_LENGTH) notes.push(match[1].replace(/ Saved at [^\n]+$/, ' The agent can read the saved file on the host.'))
    }
    if (notes.length) media.toolLeftOut = notes
  }
  return media
}
