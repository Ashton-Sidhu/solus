import { replyHtmlLayout } from '@solus/document-model/reply-html-layout'
import type { WireSessionLoadMessage } from '@solus/contracts/session-history'
import type { ArtifactLayout } from '@solus/contracts/artifact-page'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { dataDir } from '../../platform/paths'

const measurements = z.array(z.tuple([z.number().int().positive(), z.number().int().positive()])).max(12)
export type ArtifactMeasurements = z.infer<typeof measurements>

const MAX_MEASUREMENT_CACHE = 512
/** Two frame widths this close lay a render out the same way. */
const SAME_FRAME_WIDTH_PX = 4
/** The most widths one render keeps (the store's own limit). */
const MAX_FRAME_WIDTHS = 12

export function artifactLayoutId(html: string): string {
  return createHash('sha256').update(html).digest('hex')
}

/**
 * Adds one height a client measured at one frame width. A width already known
 * takes the new height; a render that keeps every width it was ever shown at
 * stays within the store's limit by dropping the width nearest the new one.
 */
export function withFrameHeight(sizes: ArtifactMeasurements, width: number, height: number): ArtifactMeasurements {
  const others = sizes.filter(([known]) => Math.abs(known - width) > SAME_FRAME_WIDTH_PX)
  if (others.length >= MAX_FRAME_WIDTHS) {
    let nearest = 0
    for (let index = 1; index < others.length; index++) {
      if (Math.abs(others[index][0] - width) < Math.abs(others[nearest][0] - width)) nearest = index
    }
    others.splice(nearest, 1)
  }
  const measured: [number, number] = [width, height]
  return [...others, measured].sort((a, b) => a[0] - b[0])
}

function versionLayoutId(workId: string, contentVersion: number): string {
  return artifactLayoutId(`artifact-version\0${workId}\0${contentVersion}`)
}

function artifactLayoutOf(sizes: ArtifactMeasurements | undefined): ArtifactLayout | undefined {
  if (!sizes?.length) return undefined
  return { height: Math.max(...sizes.map(([, height]) => height)), heights: sizes }
}

/** Stores measured HTML and artifact frame heights under one data root with a bounded in-memory cache. */
export class ArtifactLayoutStore {
  private readonly cache = new Map<string, ArtifactMeasurements | null>()

  constructor(private readonly resolveRoot: () => string = dataDir) {}

  private cacheSet(cacheKey: string, value: ArtifactMeasurements | null): void {
    this.cache.delete(cacheKey)
    this.cache.set(cacheKey, value)
    if (this.cache.size > MAX_MEASUREMENT_CACHE) {
      const oldest = this.cache.keys().next().value
      if (oldest !== undefined) this.cache.delete(oldest)
    }
  }

  /** Only dimensions are kept. A missing preview never delays history for a browser render. */
  readMeasurements(id: string): Promise<ArtifactMeasurements | undefined> {
    return this.readAt(id, this.resolveRoot())
  }

  private async readAt(id: string, root: string): Promise<ArtifactMeasurements | undefined> {
    if (!/^[0-9a-f]{64}$/.test(id)) return
    const cacheKey = `${root}\0${id}`
    const cached = this.cache.get(cacheKey)
    if (cached !== undefined) return cached ?? undefined
    try {
      const parsed = measurements.parse(JSON.parse(await readFile(join(root, 'artifact-layout', id), 'utf8')))
      this.cacheSet(cacheKey, parsed)
      return parsed
    } catch {
      this.cacheSet(cacheKey, null)
      return undefined
    }
  }

  async saveMeasurements(html: string, sizes: ArtifactMeasurements): Promise<void> {
    await this.writeMeasurements(artifactLayoutId(html), sizes, this.resolveRoot())
  }

  /**
   * A client measured a reply's HTML frame: kept, so every client that opens the
   * reply later sizes the frame before it loads (`withReplyHtmlLayouts`).
   */
  async recordFrameHeight(attachmentId: string, width: number, height: number): Promise<void> {
    if (!/^[0-9a-f]{64}$/.test(attachmentId)) return
    const root = this.resolveRoot()
    const known = await this.readAt(attachmentId, root) ?? []
    const next = withFrameHeight(known, width, height)
    if (known.length === next.length && known.every(([w, h], index) => w === next[index][0] && h === next[index][1])) return
    await this.writeMeasurements(attachmentId, next, root)
  }

  /** Keeps the frame a save check measured for one saved version, and answers it. */
  async keepVersionLayout(
    workId: string,
    contentVersion: number,
    check: { sizes?: ArtifactMeasurements } | null,
  ): Promise<ArtifactLayout | undefined> {
    const sizes = check?.sizes
    const layout = artifactLayoutOf(sizes)
    if (!sizes || !layout) return undefined
    await this.writeMeasurements(versionLayoutId(workId, contentVersion), sizes, this.resolveRoot()).catch(() => {})
    return layout
  }

  /** Adds the measured frame to each artifact receipt that names a saved version. */
  async withArtifactLayouts(messages: WireSessionLoadMessage[]): Promise<WireSessionLoadMessage[]> {
    if (!messages.some((row) => row.artifactWorkRef?.contentVersion)) return messages
    const root = this.resolveRoot()
    return Promise.all(messages.map(async (row) => {
      const ref = row.artifactWorkRef
      if (!ref?.contentVersion) return row
      const layout = artifactLayoutOf(await this.readAt(versionLayoutId(ref.workId, ref.contentVersion), root))
      return layout ? { ...row, artifactWorkRef: { ...ref, layout } } : row
    }))
  }

  /** Adds measured reply HTML frame dimensions to matching assistant replies in parallel. */
  async withReplyHtmlLayouts(messages: WireSessionLoadMessage[]): Promise<WireSessionLoadMessage[]> {
    const root = this.resolveRoot()
    return Promise.all(messages.map(async (row) => {
      const layout = row.role === 'assistant' ? replyHtmlLayout(row.content, artifactLayoutId) : undefined
      if (!layout) return row
      await Promise.all(layout.map(async (frame) => {
        const sizes = await this.readAt(frame.attachmentId, root)
        if (!sizes?.length) return
        frame.heights = sizes
        frame.height = Math.max(...sizes.map(([, height]) => height))
      }))
      return { ...row, replyHtmlLayout: layout }
    }))
  }

  private async writeMeasurements(id: string, sizes: ArtifactMeasurements, root: string): Promise<void> {
    const validated = measurements.parse(sizes)
    const directory = join(root, 'artifact-layout')
    const path = join(directory, id)
    const temporary = path + '.' + randomUUID()
    try {
      await mkdir(directory, { recursive: true })
      await writeFile(temporary, JSON.stringify(validated), { mode: 0o600 })
      await rename(temporary, path)
      this.cacheSet(`${root}\0${id}`, validated)
    } finally {
      await rm(temporary, { force: true })
    }
  }
}

export const artifactLayoutStore = new ArtifactLayoutStore()
