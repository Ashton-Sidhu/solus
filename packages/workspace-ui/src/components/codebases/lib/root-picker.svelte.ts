import type { CodebaseFolderScan, CodebaseRoot } from '@solus/contracts/codebases'
import type { Place } from '@solus/contracts/types'
import { codebasesStore, type CodebaseHost } from '../../../contexts/codebases/codebases.store.svelte'
import { heldElsewhereText, rootFor, rootHeldElsewhere, rootRefusal, rootRefusalText, type CodebaseRootRefusal } from '@solus/client-core/codebases'

export class RootPickerState {
  private chosenServerId = $state<string | null>(null)
  scan = $state<CodebaseFolderScan | null>(null)
  isScanning = $state(false)
  error = $state('')
  private scanCount = 0

  constructor(private readonly existingRoots: () => readonly CodebaseRoot[], private readonly ownCodebaseId: () => string | null = () => null) {}

  get hosts(): CodebaseHost[] {
    return codebasesStore.hosts.filter((host) => host.isReady && host.status === 'ready' && host.installationId !== null)
  }

  get host(): CodebaseHost | null {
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
      const scan = await codebasesStore.scanFolder({ serverId: host.serverId, path })
      if (count === this.scanCount) this.scan = scan
    } catch (error) {
      if (count === this.scanCount) this.error = error instanceof Error ? error.message : 'The host could not read the folder.'
    } finally {
      if (count === this.scanCount) this.isScanning = false
    }
  }

  get refusal(): CodebaseRootRefusal | null {
    const host = this.host
    if (!this.scan || !host?.installationId) return null
    if (this.scan.state === 'missing') return 'missing'
    return rootRefusal(this.existingRoots(), { installationId: host.installationId, path: this.scan.path })
  }

  get heldElsewhere(): string | null {
    const host = this.host
    if (!this.scan || !host?.installationId || this.refusal) return null
    const root = { installationId: host.installationId, path: this.scan.path }
    const holder = rootHeldElsewhere(codebasesStore.codebases, this.ownCodebaseId(), root)
    return holder ? heldElsewhereText(root, holder) : null
  }

  get choice(): Place | null {
    const host = this.host
    return this.scan && host && !this.refusal && !this.heldElsewhere ? { serverId: host.serverId, path: this.scan.path } : null
  }

  get chosenRoots(): CodebaseRoot[] {
    const host = this.host
    return this.scan && this.choice && host?.installationId ? [rootFor(host.installationId, this.scan)] : []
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
