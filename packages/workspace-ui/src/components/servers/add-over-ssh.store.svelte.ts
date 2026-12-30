import { defaultDeviceLabel } from '@solus/client-core/device-label'
import { serverConnections } from '@solus/client-core/server-connections'
import { serverFromSshAdd } from '@solus/client-core/known-host'
import { unencryptedPasswordMessage } from '@solus/client-core/ssh-password'
import { sshAddStatusCard } from '@solus/client-core/ssh-progress'
import type { SshAddProgress, SshAddResult } from '@solus/contracts/remote-machines'
import type { StatusCardState } from '@solus/contracts/types'
import { hosts, serversStore } from '../../contexts'
import { isMissingIdentityFile, sshAddOutcome, sshAddRequest } from './lib/add-over-ssh'
import { messageFor } from './lib/setup-rpc'

export type AddOverSshPhase = 'form' | 'running' | 'done'

class AddOverSshStore {
  sshTarget = $state('')
  identityFile = $state('')
  password = $state('')
  phase = $state<AddOverSshPhase>('form')
  progress = $state<SshAddProgress[]>([])
  error = $state('')
  resultMessage = $state('')
  isPasswordRequested = $state(false)
  identityFileError = $state('')
  keyPermissions = $state<{ identityFile: string; message: string } | null>(null)
  private attempt = 0
  private chosenHostId = $state<string | null>(null)
  private hasDraft = false

  get sshHostId(): string | null {
    return this.chosenHostId ?? (hosts.device ?? hosts.runOn)?.id ?? null
  }

  get sshHostName(): string {
    const hostId = this.sshHostId
    return (hostId && serversStore.hostFor(hostId)?.label) || 'the connected host'
  }

  get passwordIssue(): string {
    const hostId = this.sshHostId
    return hostId && !serverConnections.hasEncryptedConnection(hostId) ? unencryptedPasswordMessage(this.sshHostName) : ''
  }

  get statusCard(): StatusCardState | null {
    if (this.progress.length === 0 && this.phase !== 'running') return null
    return sshAddStatusCard(this.progress, {
      target: this.sshTarget.trim(),
      standing: this.phase === 'running' ? 'running' : this.phase === 'done' ? 'done' : 'failed',
      resultMessage: this.resultMessage,
      error: this.error,
    })
  }

  get canSubmit(): boolean {
    return this.phase === 'form' && !!this.sshTarget.trim() && !!this.sshHostId
  }

  open(sshHostId: string | null = null): void {
    this.startDraft(sshHostId)
    serversStore.openAddServer('', 'ssh')
  }

  ensureDraft(): void {
    if (!this.hasDraft) this.startDraft(null)
  }

  releaseDraft(): void {
    this.hasDraft = false
    this.password = ''
  }

  private startDraft(sshHostId: string | null): void {
    this.attempt++
    this.hasDraft = true
    this.chosenHostId = sshHostId
    this.sshTarget = ''
    this.identityFile = ''
    this.password = ''
    this.phase = 'form'
    this.progress = []
    this.error = ''
    this.resultMessage = ''
    this.isPasswordRequested = false
    this.identityFileError = ''
    this.keyPermissions = null
  }

  async submit(fixIdentityFilePermissions = false): Promise<void> {
    const hostId = this.sshHostId
    if (!this.canSubmit || !hostId) return
    if (this.password && this.passwordIssue) {
      this.password = ''
      this.error = this.passwordIssue
      return
    }
    const attempt = ++this.attempt
    const requestId = crypto.randomUUID()
    const password = this.password
    this.password = ''
    this.phase = 'running'
    this.progress = []
    this.error = ''
    this.isPasswordRequested = false
    this.identityFileError = ''
    this.keyPermissions = null
    const stopProgress = serverConnections.eventsFor(hostId).subscribe('host.sshProgress', (event) => {
      if (event.requestId === requestId && attempt === this.attempt) this.progress.push(event)
    })
    try {
      const request = sshAddRequest(
        { sshTarget: this.sshTarget, identityFile: this.identityFile, fixIdentityFilePermissions, password, deviceLabel: defaultDeviceLabel(), requestId },
      )
      const result = await serverConnections.apiFor(hostId).hostsAddOverSsh(request)
      if (attempt !== this.attempt) return
      await this.settle(result, hostId)
    } catch (err) {
      if (attempt !== this.attempt) return
      this.showFailure(messageFor(err))
    } finally {
      stopProgress()
    }
  }

  private async settle(result: SshAddResult, hostId: string): Promise<void> {
    const outcome = sshAddOutcome(result, {
      sshHostIsThisMachine: hostId === hosts.device?.id,
      sshHostName: this.sshHostName,
    })
    switch (outcome.kind) {
      case 'save-forwarded':
        if (result.status === 'forwarded') await serversStore.savePairedServer(serverFromSshAdd(result, null))
        break
      case 'ask-password':
        this.isPasswordRequested = true
        break
      case 'key-permissions':
        this.keyPermissions = { identityFile: outcome.identityFile, message: outcome.message }
        this.phase = 'form'
        return
    }
    if (outcome.kind === 'save-forwarded' || outcome.kind === 'forwarded-elsewhere') {
      if (outcome.kind === 'forwarded-elsewhere' && result.status === 'forwarded') void serversStore.copySettingsTo({ id: result.host.hostId, label: result.host.label })
      this.resultMessage = outcome.message
      this.phase = 'done'
      return
    }
    this.error = outcome.message
    this.phase = 'form'
  }

  private showFailure(message: string): void {
    if (this.identityFile.trim() && isMissingIdentityFile(message)) this.identityFileError = message
    else this.error = message
    this.phase = 'form'
  }

  async fixKeyPermissions(): Promise<void> {
    if (!this.keyPermissions || this.phase !== 'form') return
    await this.submit(true)
  }
}

export const addOverSshStore = new AddOverSshStore()
