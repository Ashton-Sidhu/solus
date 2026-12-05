import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import type { ArtifactStills } from '@solus/contracts/session-artifacts'
import type { RecordScope } from '../../admission/principal'
import { browserHeadlessHost } from '../../browser/surface-driver'
import { createLogger } from '../../logger'
import { dataDir } from '../../platform/paths'
import { writeAssetBytes } from '../assets/assets'
import { renderArtifactStill, type ArtifactPreviewAppearance } from './artifact-preview'
import { loadWork } from './works'

const log = createLogger('folio', 'artifact-stills.ts')


const stillsSchema = z.object({ light: z.string(), dark: z.string() })

function pointerPath(workId: string, contentHash: string): string {
  return join(dataDir(), 'artifact-stills', `${encodeURIComponent(workId)}.${encodeURIComponent(contentHash)}.json`)
}

export async function readArtifactStills(workId: string, contentHash: string): Promise<ArtifactStills | null> {
  try {
    return stillsSchema.parse(JSON.parse(await readFile(pointerPath(workId, contentHash), 'utf8')))
  } catch {
    return null
  }
}

const asked = new Set<string>()
let queue: Promise<void> = Promise.resolve()

export function requestArtifactStills(scope: RecordScope, workId: string, contentHash: string, onTaken: () => void): void {
  const key = `${workId} ${contentHash}`
  if (asked.has(key) || !browserHeadlessHost()) return
  asked.add(key)
  queue = queue.then(async () => {
    try {
      if (await takeStills(scope, workId, contentHash)) onTaken()
    } catch (error) {
      log.warn('artifact_stills_failed', { workId, error: error instanceof Error ? error.message : String(error) })
    }
  })
}

async function takeStills(scope: RecordScope, workId: string, contentHash: string): Promise<boolean> {
  const work = await loadWork(scope, workId)
  if (!work || work.contentHash !== contentHash || !work.content.trim()) return false
  const stills: ArtifactStills = {
    light: await storeStill(work.content, 'light'),
    dark: await storeStill(work.content, 'dark'),
  }
  const target = pointerPath(workId, contentHash)
  await mkdir(dirname(target), { recursive: true })
  const temporary = `${target}.${process.pid}.tmp`
  await writeFile(temporary, JSON.stringify(stills))
  await rename(temporary, target)
  return true
}

async function storeStill(html: string, appearance: ArtifactPreviewAppearance): Promise<string> {
  const dataUrl = await renderArtifactStill(html, appearance)
  const stored = await writeAssetBytes(Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'), 'png')
  return stored.id
}
