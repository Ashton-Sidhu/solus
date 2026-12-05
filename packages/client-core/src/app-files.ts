import { z } from 'zod'
import { APP_FILE_CHUNK_BYTES, APP_FILE_MAX_BYTES, appFileCallName, type AppFileView } from '@solus/contracts/apps'
import { appCallValue } from './app-calls'


export type AppHostCall = (name: string, argumentsJson: string) => Promise<string>

export interface AppFileSource {
  name: string
  type: string
  size: number
  part(offset: number, length: number): Promise<string>
}

const appFileSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  size: z.number(),
  createdAt: z.number(),
  createdBy: z.enum(['ui', 'agent', 'schedule', 'webhook', 'workflow']),
})
const beginSchema = z.object({ uploadId: z.string() })
const readSchema = z.object({ data: z.string(), size: z.number(), nextOffset: z.number().nullable() })

export function appFileRefusal(size: number): string | null {
  return size > APP_FILE_MAX_BYTES ? `An app file is at most ${APP_FILE_MAX_BYTES / 1024 / 1024} MiB.` : null
}

export async function uploadAppFile(call: AppHostCall, source: AppFileSource, onProgress?: (sentBytes: number) => void): Promise<AppFileView> {
  const refusal = appFileRefusal(source.size)
  if (refusal) throw new Error(refusal)
  const run = async (operation: 'begin' | 'chunk' | 'commit', argumentsJson: string) => appCallValue(await call(appFileCallName(operation), argumentsJson))
  const { uploadId } = beginSchema.parse(await run('begin', JSON.stringify({ name: source.name, type: source.type || 'application/octet-stream', size: source.size })))
  let index = 0
  for (let offset = 0; offset < source.size; offset += APP_FILE_CHUNK_BYTES) {
    await run('chunk', JSON.stringify({ uploadId, index, data: await source.part(offset, Math.min(APP_FILE_CHUNK_BYTES, source.size - offset)) }))
    index += 1
    onProgress?.(Math.min(offset + APP_FILE_CHUNK_BYTES, source.size))
  }
  return appFileSchema.parse(await run('commit', JSON.stringify({ uploadId })))
}

export async function readAppFileParts(call: AppHostCall, fileId: string): Promise<string[]> {
  const parts: string[] = []
  let offset: number | null = 0
  while (offset !== null) {
    const read = readSchema.parse(appCallValue(await call(appFileCallName('read'), JSON.stringify({ id: fileId, offset }))))
    parts.push(read.data)
    offset = read.nextOffset
  }
  return parts
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let start = 0; start < bytes.length; start += 0x8000) binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000))
  return btoa(binary)
}

export function blobFileSource(blob: Blob, name: string): AppFileSource {
  return {
    name,
    type: blob.type,
    size: blob.size,
    part: async (offset, length) => bytesToBase64(new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer())),
  }
}

export function blobFromParts(parts: readonly string[], type: string): Blob {
  const chunks = parts.map((part) => Uint8Array.from(atob(part), (character) => character.charCodeAt(0)))
  return new Blob(chunks, { type })
}
