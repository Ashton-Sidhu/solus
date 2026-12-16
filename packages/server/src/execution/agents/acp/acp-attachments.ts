/**
 * The native ACP blocks of the files attached to an Antigravity prompt (docs/plans/antigravity-provider.md §5.7).
 *
 * The audio, text, and PDF rules follow T3 Code (`pingdotgg/t3code` commit 72d473b6,
 * `apps/server/src/provider/acp/AntigravityAcpSupport.ts` `buildAntigravityPrompt`, with #39097, #39456, and #42594):
 *
 *   MIT License. Copyright (c) 2026 T3 Tools Inc.
 *   Permission is hereby granted, free of charge, to any person obtaining a copy
 *   of this software and associated documentation files (the "Software"), to deal
 *   in the Software without restriction, including without limitation the rights
 *   to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 *   copies of the Software, and to permit persons to whom the Software is
 *   furnished to do so, subject to the following conditions: The above copyright
 *   notice and this permission notice shall be included in all copies or
 *   substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS",
 *   WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED.
 */
import { open } from 'fs/promises'
import { extname } from 'path'
import { pathToFileURL } from 'url'
import type { z } from 'zod'
import { MAX_VIDEO_UPLOAD_BYTES, mimeTypeFor, videoMimeType } from '@solus/contracts/media-types'
import { inspectAudio } from '../../../data/assets/audio'
import type { PromptFileAttachment } from '../prompt-file-refs'
import type { AcpPromptCapabilities } from './acp-protocol'

type JsonValue = z.core.util.JSONType

export interface AcpPromptFiles {
  attachments: readonly PromptFileAttachment[] | undefined
  capabilities: AcpPromptCapabilities | undefined
  model: string | null | undefined
}

const AUDIO_MIME_TYPES = new Set([
  'audio/aac', 'audio/flac', 'audio/mp3', 'audio/mpeg', 'audio/mp4', 'audio/m4a', 'audio/x-m4a',
  'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/webm',
])
const TEXT_MIME_TYPES = new Set([
  'application/json', 'application/ld+json', 'application/javascript', 'application/typescript',
  'application/xml', 'application/yaml', 'application/x-yaml', 'application/x-sh',
])
const TEXT_FILE_EXTENSIONS = new Set([
  '.txt', '.md', '.mdx', '.json', '.jsonl', '.yaml', '.yml', '.toml', '.xml', '.csv', '.tsv', '.js', '.jsx', '.mjs',
  '.cjs', '.ts', '.tsx', '.html', '.css', '.scss', '.less', '.py', '.rs', '.go', '.java', '.kt', '.swift', '.c', '.h',
  '.cc', '.cpp', '.hpp', '.cs', '.rb', '.php', '.sh', '.bash', '.zsh', '.sql', '.graphql', '.svelte', '.vue', '.log',
  '.diff', '.patch', '.ini', '.conf',
])
const GEMINI_VIDEO_MIME_TYPES = new Set([
  'video/mp4', 'video/mpeg', 'video/mpg', 'video/quicktime', 'video/x-msvideo', 'video/avi', 'video/x-flv',
  'video/webm', 'video/x-ms-wmv', 'video/wmv', 'video/3gpp',
])
const GENERIC_MIME_TYPES = new Set(['', 'application/octet-stream', 'binary/octet-stream'])
const AUDIO_MIME_BY_EXTENSION = new Map([
  ['.aac', 'audio/aac'], ['.flac', 'audio/flac'], ['.mp3', 'audio/mpeg'], ['.m4a', 'audio/mp4'],
  ['.ogg', 'audio/ogg'], ['.oga', 'audio/ogg'], ['.opus', 'audio/ogg'], ['.wav', 'audio/wav'], ['.weba', 'audio/webm'],
])

const MAX_AUDIO_BYTES = 20 * 1024 * 1024
const MAX_TEXT_BYTES = 1024 * 1024
const MAX_TOTAL_BYTES = MAX_VIDEO_UPLOAD_BYTES

type FileKind = 'audio' | 'text' | 'pdf' | 'video'

function mediaType(file: PromptFileAttachment): string {
  const declared = file.mimeType.split(';', 1)[0]!.trim().toLowerCase()
  if (!GENERIC_MIME_TYPES.has(declared)) return declared
  return mimeTypeFor(file.name)?.toLowerCase() ?? AUDIO_MIME_BY_EXTENSION.get(extname(file.name).toLowerCase()) ?? declared
}

function kindOf(file: PromptFileAttachment, mimeType: string, files: AcpPromptFiles): FileKind | null {
  const capabilities = files.capabilities
  if (AUDIO_MIME_TYPES.has(mimeType)) return capabilities?.audio === true ? 'audio' : null
  const video = videoMimeType({ name: file.name, mimeType })
  if (video) return GEMINI_VIDEO_MIME_TYPES.has(video) && /^gemini/i.test(files.model ?? '') ? 'video' : null
  if (capabilities?.embeddedContext !== true) return null
  if (mimeType === 'application/pdf') return 'pdf'
  const isText = mimeType.startsWith('text/') || TEXT_MIME_TYPES.has(mimeType) || TEXT_FILE_EXTENSIONS.has(extname(file.name).toLowerCase())
  return isText ? 'text' : null
}

async function readUpTo(path: string, limit: number): Promise<Buffer | null> {
  const handle = await open(path, 'r').catch(() => null)
  if (!handle) return null
  try {
    const buffer = Buffer.alloc(limit + 1)
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length)
      if (bytesRead === 0) break
      length += bytesRead
    }
    return length > limit ? null : buffer.subarray(0, length)
  } catch {
    return null
  } finally {
    await handle.close().catch(() => {})
  }
}

function decodeText(bytes: Buffer): string | null {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes)
    return text.includes('\0') ? null : text
  } catch {
    return null
  }
}

export async function acpAttachmentBlocks(files: AcpPromptFiles): Promise<JsonValue[]> {
  const blocks: JsonValue[] = []
  let total = 0
  for (const file of files.attachments ?? []) {
    const mimeType = mediaType(file)
    const kind = kindOf(file, mimeType, files)
    if (!kind) continue
    const limit = kind === 'audio' ? MAX_AUDIO_BYTES : kind === 'text' ? MAX_TEXT_BYTES : MAX_TOTAL_BYTES
    if (file.size > limit || total + file.size > MAX_TOTAL_BYTES) continue
    const uri = pathToFileURL(file.path).href
    if (kind === 'pdf' || kind === 'video') {
      total += file.size
      blocks.push({ type: 'resource_link', uri, name: file.name, mimeType, size: file.size })
      continue
    }
    if (kind === 'audio' && /\.(wav|m4a)$/i.test(file.path) && !await inspectAudio(file.path).catch(() => null)) continue
    const bytes = await readUpTo(file.path, limit)
    if (!bytes || total + bytes.length > MAX_TOTAL_BYTES) continue
    if (kind === 'audio') {
      total += bytes.length
      blocks.push({ type: 'audio', data: bytes.toString('base64'), mimeType })
      continue
    }
    const text = decodeText(bytes)
    if (text === null) continue
    total += bytes.length
    blocks.push({ type: 'resource', resource: { uri, mimeType, text } })
  }
  return blocks
}
