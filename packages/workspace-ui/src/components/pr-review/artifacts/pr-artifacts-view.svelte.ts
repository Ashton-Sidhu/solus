import type { PrArtifact, PrArtifactContent } from '@solus/contracts/pr-artifacts'
import type { PullRequest } from '../../../contexts/prs/pull-request.svelte'

function versionKey({ artifact }: PrArtifactContent): string {
  return `${artifact.number}:${artifact.updatedAt}`
}

function newestFirst(artifacts: readonly PrArtifact[]): PrArtifact[] {
  return [...artifacts].sort((a, b) => Date.parse(b.updatedAt ?? '') - Date.parse(a.updatedAt ?? '') || a.number - b.number)
}

export class PrArtifactsView {
  isLoading = $state(false)
  loadError = $state<string | null>(null)
  selectedNumber = $state<number | null>(null)
  content = $state<PrArtifactContent | null>(null)
  contentError = $state<string | null>(null)
  isDeleting = $state(false)
  previewedVersion = $state<string | null>(null)

  readonly artifacts = $derived.by(() => {
    const artifacts = this.pullRequest.artifacts
    return artifacts ? newestFirst(artifacts) : null
  })
  readonly selected = $derived(this.artifacts?.find((artifact) => artifact.number === this.selectedNumber) ?? null)
  readonly isPreviewing = $derived(this.content !== null && this.previewedVersion === versionKey(this.content))

  constructor(private readonly pullRequest: PullRequest) {}

  async load(): Promise<void> {
    if (this.isLoading) return
    this.isLoading = true
    this.loadError = null
    try {
      const artifacts = newestFirst(await this.pullRequest.loadArtifacts({ force: true }))
      const kept = artifacts.find((artifact) => artifact.number === this.selectedNumber)
      await this.select(kept ?? artifacts[0] ?? null)
    } catch (error) {
      this.loadError = error instanceof Error ? error.message : String(error)
    } finally {
      this.isLoading = false
    }
  }

  async select(artifact: PrArtifact | null): Promise<void> {
    this.selectedNumber = artifact?.number ?? null
    this.contentError = null
    if (!artifact) {
      this.content = null
      return
    }
    if (this.content?.artifact.number !== artifact.number || this.content.artifact.updatedAt !== artifact.updatedAt) this.content = null
    try {
      const content = await this.pullRequest.readArtifact(artifact)
      if (this.selectedNumber === artifact.number) this.content = content
    } catch (error) {
      if (this.selectedNumber === artifact.number) this.contentError = error instanceof Error ? error.message : String(error)
    }
  }

  togglePreview(): void {
    this.previewedVersion = this.isPreviewing || !this.content ? null : versionKey(this.content)
  }

  async delete(artifact: PrArtifact): Promise<string | null> {
    if (this.isDeleting) return null
    this.isDeleting = true
    try {
      await this.pullRequest.deleteArtifact(artifact.name)
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    } finally {
      this.isDeleting = false
    }
    await this.load()
    return null
  }
}
