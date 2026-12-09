import type { HostListing } from '@solus/contracts/host-list'
import { EARLIER_ROUTE_RECHECK_MS, type HostRoute } from '@solus/contracts/host-routes'
import type { ForwardedHost, ForwardedHostState } from '@solus/contracts/remote-machines'
import type { HostOperatingSystem } from '@solus/contracts/types'
import { createLogger } from '../logger'
import { readHostRecords, saveHostConnection, hostCredential, removeHostListing, onHostRecordRemoved } from '../host/host-list'
import { SshForwardAuthError, type SshTarget } from '../platform/ssh'
import { AuthNeeded } from './ssh-provisioner'
import type { MachineClient, MachineForward } from './wsl'
import { formatSshTarget, parseSshTarget } from './ssh-targets'
import { getHostId } from '../admission/auth'

const log = createLogger('main', 'forwarded-hosts')


const FIRST_RETRY_MS = 1_000
const MAX_RETRY_MS = EARLIER_ROUTE_RECHECK_MS

interface ForwardRecord {
  hostId: string
  label: string
  sshTarget: string
  identityFile?: string
  os?: HostOperatingSystem
  remotePort: number
  localPort?: number
  identityKey: string
  sessionToken: string
  startedBySolus: boolean
}

export interface NewForward {
  hostId: string
  label: string
  target: SshTarget
  os?: HostOperatingSystem
  remotePort: number
  identityKey: string
  sessionToken: string
  startedBySolus: boolean
  authSecret?: string
}

export interface ForwardedHostsDeps {
  ssh: Pick<MachineClient, 'forward'>
  remotePort: (target: SshTarget, authSecret?: string) => Promise<number | null>
  onChange: (hosts: ForwardedHost[]) => void
  setTimeoutFn?: typeof setTimeout
  clearTimeoutFn?: typeof clearTimeout
}

interface LiveForward {
  forward: MachineForward | null
  state: ForwardedHostState
  error?: string
  retryMs: number
  timer: ReturnType<typeof setTimeout> | null
}

export class ForwardedHosts {
  private readonly live = new Map<string, LiveForward>()
  private readonly authSecrets = new Map<string, string>()
  private isClosed = false

  private readonly stopRemoval: () => void

  constructor(private readonly deps: ForwardedHostsDeps) {
    this.stopRemoval = onHostRecordRemoved(({ listing }) => {
      this.close(listing.hostId)
      this.live.delete(listing.hostId)
      this.authSecrets.delete(listing.hostId)
      this.notify()
    })
  }

  start(): void {
    for (const record of this.load()) void this.open(record)
  }

  list(): ForwardedHost[] {
    return this.load().map((record) => this.describe(record))
  }

  async add(host: NewForward): Promise<ForwardedHost> {
    const record: ForwardRecord = {
      hostId: host.hostId,
      label: host.label,
      sshTarget: formatSshTarget(host.target),
      remotePort: host.remotePort,
      identityKey: host.identityKey,
      sessionToken: host.sessionToken,
      startedBySolus: host.startedBySolus,
    }
    if (host.target.identityFile) record.identityFile = host.target.identityFile
    if (host.os) record.os = host.os
    this.close(host.hostId)
    this.live.delete(host.hostId)
    this.save(record)
    if (host.authSecret) this.authSecrets.set(host.hostId, host.authSecret)
    else this.authSecrets.delete(host.hostId)
    await this.open(record)
    const opened = this.live.get(host.hostId)
    if (opened?.state !== 'open') throw new Error(opened?.error ?? `The SSH forward to ${host.label} did not open.`)
    return this.describe(this.find(host.hostId) ?? record)
  }

  credential(hostId: string): string | null {
    return this.find(hostId)?.sessionToken ?? null
  }

  record(hostId: string): (Pick<ForwardRecord, 'os' | 'startedBySolus' | 'label'> & { target: SshTarget; authSecret: string | undefined }) | null {
    const record = this.find(hostId)
    return record ? { target: recordTarget(record), authSecret: this.authSecrets.get(hostId), os: record.os, startedBySolus: record.startedBySolus, label: record.label } : null
  }

  async unlock(hostId: string, authSecret: string): Promise<ForwardedHost> {
    const record = this.find(hostId)
    if (!record) throw new Error('This host does not forward to that machine.')
    const live = this.live.get(hostId)
    if (live?.state === 'needs-auth') {
      live.state = 'reconnecting'
      live.error = undefined
      this.authSecrets.set(hostId, authSecret)
      this.notify()
      await this.open(record)
    }
    return this.describe(this.find(hostId) ?? record)
  }

  remove(hostId: string): boolean {
    const removed = removeHostListing(hostId)
    if (removed) log.info('forwarded_host_removed', { hostId })
    return removed
  }

  async closeAll(): Promise<void> {
    this.isClosed = true
    this.stopRemoval()
    await Promise.allSettled([...this.live.keys()].map((hostId) => this.close(hostId)))
  }

  private async open(record: ForwardRecord): Promise<void> {
    if (this.isClosed) return
    const fresh: LiveForward = { forward: null, state: 'reconnecting', retryMs: FIRST_RETRY_MS, timer: null }
    const live = this.live.get(record.hostId) ?? fresh
    this.live.set(record.hostId, live)
    const target = recordTarget(record)
    const authSecret = this.authSecrets.get(record.hostId)
    try {
      const remotePort = await this.deps.remotePort(target, authSecret).catch((error: Error) => {
        if (error instanceof AuthNeeded) throw error
        return null
      }) ?? record.remotePort
      if (this.isClosed || this.live.get(record.hostId) !== live) return
      const forward = await this.deps.ssh.forward(target, remotePort, '/health', record.localPort, authSecret)
      if (this.isClosed || this.live.get(record.hostId) !== live) {
        forward.close()
        return
      }
      live.forward = forward
      live.state = 'open'
      live.error = undefined
      live.retryMs = FIRST_RETRY_MS
      this.remember(record.hostId, { localPort: forward.localPort, remotePort })
      log.info('forward_opened', { hostId: record.hostId, localPort: forward.localPort })
      void forward.exited.then(() => {
        if (live.forward !== forward || this.isClosed) return
        live.forward = null
        log.info('forward_closed', { hostId: record.hostId })
        this.retry(record.hostId, live, 'The SSH connection closed.')
      })
    } catch (error) {
      if (error instanceof SshForwardAuthError) this.waitForAuth(record.hostId, live, error.message)
      else if (error instanceof AuthNeeded) this.waitForAuth(record.hostId, live, authSecret ? error.message : undefined)
      else this.retry(record.hostId, live, error instanceof Error ? error.message : String(error))
    }
    this.notify()
  }

  private waitForAuth(hostId: string, live: LiveForward, refusal: string | undefined): void {
    if (this.isClosed || this.live.get(hostId) !== live) return
    live.state = 'needs-auth'
    live.error = refusal
    live.retryMs = FIRST_RETRY_MS
    this.authSecrets.delete(hostId)
    log.info('forward_needs_auth', { hostId })
  }

  private retry(hostId: string, live: LiveForward, reason: string): void {
    if (this.isClosed || this.live.get(hostId) !== live) return
    live.state = live.retryMs >= MAX_RETRY_MS ? 'failed' : 'reconnecting'
    live.error = reason
    const wait = live.retryMs
    live.retryMs = Math.min(live.retryMs * 2, MAX_RETRY_MS)
    live.timer = (this.deps.setTimeoutFn ?? setTimeout)(() => {
      live.timer = null
      const record = this.find(hostId)
      if (record) void this.open(record)
    }, wait)
    this.notify()
  }

  private close(hostId: string): Promise<number | null> | undefined {
    const live = this.live.get(hostId)
    if (!live) return
    if (live.timer) (this.deps.clearTimeoutFn ?? clearTimeout)(live.timer)
    live.timer = null
    const forward = live.forward
    live.forward = null
    forward?.close()
    return forward?.exited
  }

  private describe(record: ForwardRecord): ForwardedHost {
    const live = this.live.get(record.hostId)
    const port = live?.forward?.localPort ?? record.localPort
    const route: HostRoute = { kind: 'forwarded', url: `http://127.0.0.1:${port ?? 0}`, viaHostId: getHostId(), source: 'ssh' }
    const host: ForwardedHost = {
      hostId: record.hostId,
      label: record.label,
      sshTarget: record.sshTarget,
      route,
      identityKey: record.identityKey,
      state: live?.state ?? 'reconnecting',
      startedBySolus: record.startedBySolus,
    }
    if (record.os) host.os = record.os
    if (live?.error && live.state !== 'open') host.error = live.error
    return host
  }

  private remember(hostId: string, ports: { localPort: number; remotePort: number }): void {
    const stored = this.load()
    const record = stored.find((candidate) => candidate.hostId === hostId)
    if (!record || (record.localPort === ports.localPort && record.remotePort === ports.remotePort)) return
    record.localPort = ports.localPort
    record.remotePort = ports.remotePort
    this.save(record)
  }

  private notify(): void {
    this.deps.onChange(this.list())
  }

  private find(hostId: string): ForwardRecord | undefined {
    return this.load().find((record) => record.hostId === hostId)
  }

  private load(): ForwardRecord[] {
    return readHostRecords().flatMap(({ listing, forward, forgotten }) => {
      const sessionToken = hostCredential(listing.hostId, 'forward')
      if (forgotten || !forward || !sessionToken || !listing.identityKey) return []
      return [{ ...forward, hostId: listing.hostId, label: listing.label,
        os: listing.os, identityKey: listing.identityKey, sessionToken }]
    })
  }

  private save({ hostId, label, os, identityKey, sessionToken, ...settings }: ForwardRecord): void {
    const listing: HostListing = { id: hostId, hostId, label, identityKey,
      lastConnected: Date.now(), routes: settings.localPort ? [{ kind: 'forwarded', url: `http://127.0.0.1:${settings.localPort}`, viaHostId: getHostId(), source: 'ssh' }] : [] }
    if (os) listing.os = os
    saveHostConnection(listing, { kind: 'forward', settings, token: sessionToken })
  }
}

function recordTarget(record: ForwardRecord): SshTarget {
  const target = parseSshTarget(record.sshTarget)
  if (record.identityFile) target.identityFile = record.identityFile
  return target
}
