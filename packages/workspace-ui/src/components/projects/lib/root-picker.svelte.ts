import type { ProjectFolderScan, ProjectRoot } from '@solus/contracts/projects'
import type { Place } from '@solus/contracts/types'
import { projectsStore } from '../../../contexts/projects/projects.store.svelte'
import type { ProjectHost } from '../../../contexts/projects/project-copies.svelte'
import { heldElsewhereText, rootFor, rootHeldElsewhere, rootRefusal, rootRefusalText, type ProjectRootRefusal } from '@solus/client-core/projects'

export class RootPickerState {
  private chosenServerId = $state<string | null>(null)
  scan = $state<ProjectFolderScan | null>(null)
  isScanning = $state(false)
  error = $state('')
  private scanCount = 0

  constructor(private readonly existingRoots: () => readonly ProjectRoot[], private readonly ownProjectId: () => string | null = () => null) {}

  get hosts(): ProjectHost[] {
    return projectsStore.hosts.filter((host) => host.isReady && host.status === 'ready' && host.hostId !== null)
  }

  get host(): ProjectHost | null {
    const hosts = this.hosts
    return hosts.find((host) => host.serverId === this.chosenServerId) ?? hosts[0] ?? null
  }

  chooseHost(serverId: string): void {
    if (serverId === this.host?.serverId) return
    this.chosenServerId = serverId
    this.clear()
  }

  async scanFolder(path: string): Promise<void> {
    const host = this.host
    if (!host) return
    const count = ++this.scanCount
    this.chosenServerId = host.serverId
    this.scan = null
    this.error = ''
    this.isScanning = true
    try {
      const scan = await projectsStore.scanFolder({ serverId: host.serverId, path })
      if (count === this.scanCount) this.scan = scan
    } catch (error) {
      if (count === this.scanCount) this.error = error instanceof Error ? error.message : 'The host could not read the folder.'
    } finally {
      if (count === this.scanCount) this.isScanning = false
    }
  }

  get refusal(): ProjectRootRefusal | null {
    const host = this.host
    if (!this.scan || !host?.hostId) return null
    if (this.scan.state === 'missing') return 'missing'
    return rootRefusal(this.existingRoots(), { hostId: host.hostId, path: this.scan.path })
  }

  get heldElsewhere(): string | null {
    const host = this.host
    if (!this.scan || !host?.hostId || this.refusal) return null
    const root = { hostId: host.hostId, path: this.scan.path }
    const holder = rootHeldElsewhere(projectsStore.projects, this.ownProjectId(), root)
    return holder ? heldElsewhereText(root, holder) : null
  }

  get choice(): Place | null {
    const host = this.host
    return this.scan && host && !this.refusal && !this.heldElsewhere ? { serverId: host.serverId, path: this.scan.path } : null
  }

  get chosenRoots(): ProjectRoot[] {
    const host = this.host
    return this.scan && this.choice && host?.hostId ? [rootFor(host.hostId, this.scan)] : []
  }

  get problemText(): string | null {
    if (this.error) return this.error
    const refusal = this.refusal
    if (refusal) return rootRefusalText(refusal)
    if (this.heldElsewhere) return this.heldElsewhere
    return this.choice ? null : 'The host could not read the folder.'
  }

  clear(): void {
    this.scanCount++
    this.scan = null
    this.error = ''
    this.isScanning = false
  }
}
