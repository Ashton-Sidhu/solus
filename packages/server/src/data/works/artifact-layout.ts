import { replyHtmlLayout } from '@solus/document-model/reply-html-layout'
import { MAX_REPLY_VISUAL_TEXT, type ReplyHtmlLayout, type WireSessionLoadMessage } from '@solus/contracts/session-history'
import type { ArtifactLayout } from '@solus/contracts/artifact-page'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { dataDir } from '../../platform/paths'
import { staticVisualText } from './visual-text'

const measurements = z.array(z.tuple([z.number().int().positive(), z.number().int().positive()])).max(12)
export type ArtifactMeasurements = z.infer<typeof measurements>

const MAX_MEASUREMENT_CACHE = 512
const SAME_FRAME_WIDTH_PX = 4
const MAX_FRAME_WIDTHS = 12

export function artifactLayoutId(html: string): string {
  return createHash('sha256').update(html).digest('hex')
}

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

export function versionLayoutId(workId: string, contentVersion: number): string {
  return artifactLayoutId(`artifact-version\0${workId}\0${contentVersion}`)
}

function artifactLayoutOf(sizes: ArtifactMeasurements | undefined): ArtifactLayout | undefined {
  if (!sizes?.length) return undefined
  return { height: Math.max(...sizes.map(([, height]) => height)), heights: sizes }
}

export class ArtifactLayoutStore {
  private readonly cache = new Map<string, ArtifactMeasurements | null>()
  private readonly textCache = new Map<string, string | null>()
  private revision = 0

  get layoutRevision(): number { return this.revision }

  constructor(private readonly resolveRoot: () => string = dataDir) {}

  private cacheSet<T>(cache: Map<string, T | null>, cacheKey: string, value: T | null): void {
    cache.delete(cacheKey)
    cache.set(cacheKey, value)
    if (cache.size > MAX_MEASUREMENT_CACHE) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
  }

  readMeasurements(id: string): Promise<ArtifactMeasurements | undefined> {
    return this.readAt(id, this.resolveRoot())
  }

  private async readAt(id: string, root: string): Promise<ArtifactMeasurements | undefined> {
    if (!/^[0-9a-f]{64}$/.test(id)) return
    const cacheKey = `${root}\0${id}`
    const cached = this.cache.get(cacheKey)
    if (cached !== undefined) return cached ?? undefined
    const revision = this.revision
    try {
      const parsed = measurements.parse(JSON.parse(await readFile(join(root, 'artifact-layout', id), 'utf8')))
      if (revision === this.revision) this.cacheSet(this.cache, cacheKey, parsed)
      return parsed
    } catch {
      if (revision === this.revision) this.cacheSet(this.cache, cacheKey, null)
      return undefined
    }
  }

  private async readTextAt(id: string, root: string): Promise<string | undefined> {
    if (!/^[0-9a-f]{64}$/.test(id)) return
    const cacheKey = `${root}\0${id}`
    const cached = this.textCache.get(cacheKey)
    if (cached !== undefined) return cached ?? undefined
    const revision = this.revision
    const text = await readFile(join(root, 'artifact-layout', `${id}.text`), 'utf8').then(
      (contents) => contents.slice(0, MAX_REPLY_VISUAL_TEXT) || null,
      () => null,
    )
    if (revision === this.revision) this.cacheSet(this.textCache, cacheKey, text)
    return text ?? undefined
  }

  async saveMeasurements(html: string, sizes: ArtifactMeasurements, text?: string): Promise<void> {
    const id = artifactLayoutId(html)
    const root = this.resolveRoot()
    if (text) await this.writeText(id, text.slice(0, MAX_REPLY_VISUAL_TEXT), root)
    await this.writeMeasurements(id, sizes, root)
  }

  private async visualText(frame: ReplyHtmlLayout, content: string, root: string): Promise<string | undefined> {
    const saved = await this.readTextAt(frame.attachmentId, root)
    if (saved !== undefined) return saved
    const cacheKey = `static\0${frame.attachmentId}`
    let text = this.textCache.get(cacheKey)
    if (text === undefined) {
      text = staticVisualText(content.slice(frame.bodyStart, frame.bodyEnd)) || null
      this.cacheSet(this.textCache, cacheKey, text)
    }
    return text ?? undefined
  }

  async replyLayoutOf(content: string): Promise<ReplyHtmlLayout[] | undefined> {
    const frames = replyHtmlLayout(content, artifactLayoutId)
    if (!frames) return
    const root = this.resolveRoot()
    await Promise.all(frames.map(async (frame) => {
      const [sizes, text] = await Promise.all([this.readAt(frame.attachmentId, root), this.visualText(frame, content, root)])
      if (text) frame.text = text
      if (!sizes?.length) return
      frame.heights = sizes
      frame.height = Math.max(...sizes.map(([, height]) => height))
    }))
    return frames
  }

  async hasSavedText(id: string): Promise<boolean> {
    return await this.readTextAt(id, this.resolveRoot()) !== undefined
  }

  async recordFrameHeight(attachmentId: string, width: number, height: number): Promise<void> {
    if (!/^[0-9a-f]{64}$/.test(attachmentId)) return
    const root = this.resolveRoot()
    const known = await this.readAt(attachmentId, root) ?? []
    const next = withFrameHeight(known, width, height)
    if (known.length === next.length && known.every(([w, h], index) => w === next[index][0] && h === next[index][1])) return
    await this.writeMeasurements(attachmentId, next, root)
  }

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

  async withReplyHtmlLayouts(messages: WireSessionLoadMessage[]): Promise<WireSessionLoadMessage[]> {
    return Promise.all(messages.map(async (row) => {
      const layout = row.role === 'assistant' ? await this.replyLayoutOf(row.content) : undefined
      return layout ? { ...row, replyHtmlLayout: layout } : row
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
      this.revision++
      this.cacheSet(this.cache, `${root}\0${id}`, validated)
    } finally {
      await rm(temporary, { force: true })
    }
  }

  private async writeText(id: string, text: string, root: string): Promise<void> {
    const directory = join(root, 'artifact-layout')
    const path = join(directory, `${id}.text`)
    const temporary = path + '.' + randomUUID()
    try {
      await mkdir(directory, { recursive: true })
      await writeFile(temporary, text, { mode: 0o600 })
      await rename(temporary, path)
      this.revision++
      this.cacheSet(this.textCache, `${root}\0${id}`, text)
    } finally {
      await rm(temporary, { force: true })
    }
  }
}

export const artifactLayoutStore = new ArtifactLayoutStore()
