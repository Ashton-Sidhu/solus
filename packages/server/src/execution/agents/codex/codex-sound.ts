import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, open, rename, unlink } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'
import { storedAssetPath } from '../../../data/assets/asset-paths'
import { wavBytes } from '../../../data/assets/wav'
import type { ToolResultMedia } from '../../../data/assets/tool-result-media'
import type { CodexHistoryItem } from './codex-utils'

const soundTools = new Set(['sound.generate_audio', 'sound.extend_audio', 'sound.get_audio_result'])
const soundResult = z.object({
  content: z.array(z.object({
    type: z.string(),
    mimeType: z.string().optional(),
    name: z.string().optional(),
    isError: z.boolean().optional(),
    text: z.string().optional(),
    uri: z.string().optional(),
    size: z.number().optional(),
    _meta: z.object({ 'openai/downloadUrl': z.string().optional() }).nullish(),
  })),
  isError: z.boolean().optional(),
  structuredContent: z.object({ isError: z.boolean().optional() }).nullish(),
})

export function isCodexSound(item: CodexHistoryItem): boolean {
  return item.type === 'mcpToolCall' && item.server === 'codex_apps' && soundTools.has(item.tool ?? '')
}

function soundClip(result: z.infer<typeof soundResult> | undefined) {
  const wav = result?.content.find(part => part.type === 'resource_link' && part.mimeType === 'audio/wav')
  if (!wav?.name || !/^(?:sound|music)-\d{1,3}(?:\.\d{1,2})?s-[0-9a-f]{12}\.wav$/.test(wav.name)) return
  if (!wav.uri?.startsWith('sediment://') || !wav.size || !Number.isSafeInteger(wav.size) || wav.size < 45 || wav.size > 116_000_000) return
  // Codex replays the resource URI on reopen, long after the signed download URL expires.
  const assetId = createHash('sha256').update(wav.uri).digest('hex') + '.wav'
  return { assetId, size: wav.size, url: wav._meta?.['openai/downloadUrl'] }
}

function failed(item: CodexHistoryItem, result: z.infer<typeof soundResult> | undefined) {
  return item.status === 'failed' || !!item.error || result?.isError || result?.structuredContent?.isError || result?.content.some(part => part.isError)
}

export function codexSoundOutput(item: CodexHistoryItem): ToolResultMedia {
  const result = soundResult.safeParse(item.result).data
  const message = z.object({ message: z.string() }).safeParse(item.error).data?.message ??
    result?.content.find(part => part.type === 'text')?.text ?? ''
  if (failed(item, result) || /resource_exhausted|moderation_blocked|generation failed/i.test(message)) {
    const reason = message.replace(/https?:\/\/\S+|sediment:\/\/\S+|Task ID:\s*\S+/gi, '').trim()
    return { toolLeftOut: [reason.slice(0, 500) || 'Sound could not generate this clip.'] }
  }
  const clip = soundClip(result)
  if (clip && existsSync(storedAssetPath(clip.assetId))) {
    return { toolAudio: [{ assetId: clip.assetId, mimeType: 'audio/wav' }] }
  }
  if (result?.content.some(part => part.type === 'resource_link')) {
    return { toolLeftOut: ['The Sound clip could not be saved on this host.'] }
  }
  return {}
}

export async function saveCodexSound(item: CodexHistoryItem, signal: AbortSignal): Promise<void> {
  const result = soundResult.safeParse(item.result).data
  if (item.status !== 'completed' || failed(item, result) || signal.aborted) return
  const clip = soundClip(result)
  if (!clip?.url) return
  if (!/^https:\/\/sdmnt[a-z0-9]+\.oaiusercontent\.com\//.test(clip.url)) return
  const target = storedAssetPath(clip.assetId)
  if (existsSync(target)) return
  const temporary = target + '.' + randomUUID() + '.tmp'
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(60_000)])
  try {
    const response = await fetch(clip.url, { signal: timeout, redirect: 'error' })
    if (response.status !== 200 || !response.body) {
      await response.body?.cancel()
      return
    }
    await mkdir(dirname(target), { recursive: true })
    const file = await open(temporary, 'wx', 0o600)
    try {
      let remaining = clip.size
      for await (const chunk of response.body) {
        remaining -= chunk.byteLength
        if (remaining < 0) return
        await file.writeFile(chunk)
      }
      if (remaining !== 0) return
    } finally {
      await file.close()
    }
    if (await wavBytes(temporary) !== clip.size || timeout.aborted) return
    await rename(temporary, target)
  } catch {
    // Network errors may include the signed URL. The tool row reports a missing clip.
  } finally {
    await unlink(temporary).catch(() => {})
  }
}
