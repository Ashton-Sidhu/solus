import { isSolusApiId } from '@solus/contracts/uplink'
import { SvelteMap } from 'svelte/reactivity'
import type { ConnectionsServerInfo } from '@solus/contracts/host-api'
import type { ShareDialogLog, ShareLink, ShareList, ShareResource, ShareResourceKind, ShareRole, ShareSetLinkRequest, ShareSetRequest } from '@solus/contracts/sharing'
import { localApi } from '@solus/client-core/local-api'
import type { User } from '@solus/contracts/user'
import type { SessionActionLeaf } from '@solus/contracts/permissions'
import { serverConnections } from '@solus/client-core/server-connections'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { uplinkAccountSource } from '@solus/client-core/uplink-account'
import { workspaceFor, workspaceTarget } from '@solus/client-core/workspace-registry'
import { serversStore } from '../connections/servers.store.svelte'
import { toasts } from '../../lib/toasts'
import { notificationsStore } from '../notifications/notifications.store.svelte'
import { hostLinkContext, linkPresentation, sameScope, scopeOf, scopeRequestFor, withPersonRole, withoutPerson, type GuestLinkContext, type ShareScope } from '../../components/sharing/lib/share-rows'
import { provideResourceRoles } from './resource-roles'
import { accountStore } from '../account/account.store.svelte'
import { appLinkUrl } from './app-link'
import { uplinkStore } from '../connections/uplink.store.svelte'
import { organizationPeople, type OrganizationPeople } from '../../components/users/lib/organization-people'
import { CloudPublication, type PublishStatus } from './cloud-publication'


export interface SharePublication {
  sourceServerId: string
  organizationId: string
  organizationName: string
  status: PublishStatus
}

export interface ShareDialogTarget {
  serverId: string
  resource: ShareResource
  title: string
  publication?: SharePublication
}

export interface HostIdentity {
  accountConnectionsUrl?: string
  principal: ConnectionsServerInfo['principal']
  userId: string | null
  user: User | null
}

const NO_ORGANIZATION = ''

function listKey(serverId: string, resource: ShareResource): string {
  return `${serverId}|${resource.kind}|${resource.id}`
}

export function logShareDialog(event: ShareDialogLog['event'], target: Pick<ShareDialogTarget, 'serverId' | 'resource'> | null, error?: string): void {
  const row: ShareDialogLog = {
    event,
    serverId: target?.serverId,
    resourceKind: target?.resource.kind,
    resourceId: target?.resource.id,
    error,
  }
  if (error === undefined) console.info('[Solus][ShareDialog]', row)
  else console.warn('[Solus][ShareDialog]', row)
  localApi.logShareDialog?.(row)
}



export class SharesStore {
  readonly lists = new SvelteMap<string, ShareList>()
  readonly identities = new SvelteMap<string, HostIdentity>()
  private readonly directories = new SvelteMap<string, OrganizationPeople | null>()
  dialog = $state<ShareDialogTarget | null>(null)
  busy = $state(false)
  readonly publication = new CloudPublication((serverId, resource) => { this.lists.delete(listKey(serverId, resource)) })
  readonly linkOrigins = new SvelteMap<string, string | null>()
  private readonly loads = new Map<string, Promise<ShareList | null>>()
  private readonly linkOriginsAsked = new Map<string, { serverId: string; resource: ShareResource }>()
  private stopWatching: (() => void) | null = null

  watch(): void {
    if (this.stopWatching) return
    const stopRoutes = subscribeAllHosts('host.uplinkStatusChanged', (serverId) => {
      for (const asked of this.linkOriginsAsked.values()) {
        if (asked.serverId === serverId) void this.loadLinkOrigin(serverId, asked.resource)
      }
    })
    const stopShares = subscribeAllHosts('share.changed', (serverId, change) => {
      const key = listKey(serverId, change.resource)
      if (this.lists.has(key) || this.dialog && listKey(this.dialog.serverId, this.dialog.resource) === key) {
        void this.load(serverId, change.resource, { force: true })
      }
      const me = this.identities.get(serverId)?.userId
      if (me && change.removedUserIds.includes(me)) {
        if (notificationsStore.wants('share_revoked')) toasts.info(change.changedBy ? `Access removed by ${change.changedBy.displayName}` : 'Access removed')
        this.lists.delete(key)
      }
    })
    this.stopWatching = () => { stopRoutes(); stopShares() }
  }

  listFor(serverId: string, resource: ShareResource): ShareList | undefined {
    return this.lists.get(listKey(serverId, resource))
  }

  async load(serverId: string, resource: ShareResource, options: { force?: boolean } = {}): Promise<ShareList | null> {
    this.watch()
    const key = listKey(serverId, resource)
    if (!options.force) {
      const cached = this.lists.get(key)
      if (cached) return cached
      const inFlight = this.loads.get(key)
      if (inFlight) return inFlight
    }
    const load = serverConnections.apiFor(serverId).shareGet({ resource })
      .then((list) => {
        this.lists.set(key, list)
        return list
      })
      .catch(() => {
        this.lists.delete(key)
        return null
      })
      .finally(() => { this.loads.delete(key) })
    this.loads.set(key, load)
    return load
  }

  async identityFor(serverId: string, refresh = false): Promise<HostIdentity> {
    const info = await serverConnections.serverInfoFor(serverId, refresh)
    const identity: HostIdentity = {
      principal: info.principal,
      accountConnectionsUrl: info.accountConnectionsUrl,
      userId: info.userId ?? null,
      user: info.user ?? null,
    }
    this.identities.set(serverId, identity)
    return identity
  }

  get directory(): OrganizationPeople | null {
    return this.directories.get(serversStore.activeOrganizationId ?? NO_ORGANIZATION) ?? null
  }

  get directoryLoaded(): boolean {
    return this.directories.has(serversStore.activeOrganizationId ?? NO_ORGANIZATION)
  }

  async loadDirectory(refresh = false): Promise<OrganizationPeople | null> {
    const organizationId = serversStore.activeOrganizationId
    const key = organizationId ?? NO_ORGANIZATION
    if (!refresh && this.directories.has(key)) return this.directories.get(key) ?? null
    const source = uplinkAccountSource()
    try {
      const directory = organizationId && source ? await source.loadOrganizationDirectory(organizationId) : null
      const people = directory ? organizationPeople(directory) : null
      this.directories.set(key, people)
      return people
    } catch (error) {
      if (!this.directories.has(key)) this.directories.set(key, null)
      throw error
    }
  }

  linkContext(serverId: string, resource: ShareResource): GuestLinkContext {
    if (isSolusApiId(serverId)) {
      const workspace = workspaceFor(serversStore.workspaces, serverId)
      const origin = workspace ? workspaceTarget(workspace).uplink?.directoryUrl : undefined
      return origin ? { kind: 'origin', origin } : { kind: 'checking' }
    }
    const key = listKey(serverId, resource)
    if (!this.linkOriginsAsked.has(key)) void this.loadLinkOrigin(serverId, resource)
    return hostLinkContext(this.linkOrigins.get(key))
  }

  async loadLinkOrigin(serverId: string, resource: ShareResource): Promise<string | null> {
    const key = listKey(serverId, resource)
    this.linkOriginsAsked.set(key, { serverId, resource })
    let origin: string | null = null
    try {
      origin = (await serverConnections.apiFor(serverId).shareLinkOrigin(resource)).origin
    } catch {
    }
    this.linkOrigins.set(key, origin)
    return origin
  }

  canShareFrom(serverId: string, kind: ShareResourceKind): boolean {
    if (kind === 'session') return true
    return isSolusApiId(serverId) || (accountStore.state.kind === 'signed-in' && !!serversStore.activeOrganizationId)
  }

  open(target: ShareDialogTarget): Promise<void> {
    if (this.busy) {
      logShareDialog('share_dialog_open_skipped_busy', target)
      return Promise.resolve()
    }
    logShareDialog('share_dialog_open_requested', target)
    this.busy = true
    return this.openTarget(target)
      .catch((error) => {
        logShareDialog('share_dialog_open_failed', target, error instanceof Error ? error.message : String(error))
        toasts.error(error instanceof Error ? error.message : 'Could not open cloud sharing')
      })
      .finally(() => { this.busy = false })
  }

  private async openTarget(target: ShareDialogTarget): Promise<void> {
    const cloudServerId = this.publication.cloudHomeOf(target.serverId, target.resource)
    if (cloudServerId) {
      await this.publication.reachCloud(cloudServerId)
      await this.openList(cloudServerId, target)
      return
    }
    if (target.resource.kind === 'session') {
      await this.openList(target.serverId, target)
      return
    }
    const organizationId = accountStore.state.kind === 'signed-in' ? serversStore.activeOrganizationId : null
    if (!organizationId) {
      toasts.error('Sign in to share this work.', { description: 'Share puts a work in your organization on Solus Cloud, where the people you choose can open it.' })
      return
    }
    this.dialog = {
      serverId: target.serverId,
      resource: target.resource,
      title: target.title,
      publication: {
        sourceServerId: target.serverId,
        organizationId,
        organizationName: serversStore.activeOrganizationName ?? 'your organization',
        status: { kind: 'pending' },
      },
    }
    logShareDialog('share_dialog_target_set', this.dialog)
    void this.publishDialog(this.dialog)
  }

  private async openList(serverId: string, target: ShareDialogTarget): Promise<void> {
    void this.loadDirectory(true).catch(() => {
    })
    if (!isSolusApiId(serverId)) {
      void this.loadLinkOrigin(serverId, target.resource)
      void uplinkStore.refresh(serverId)
    }
    const list = await this.load(serverId, target.resource, { force: true })
    if (!list) {
      throw new Error(isSolusApiId(serverId)
        ? 'This resource has not reached Solus Cloud yet. Open its cloud copy before sharing.'
        : `This host could not open sharing for this ${target.resource.kind}.`)
    }
    this.dialog = { serverId, resource: target.resource, title: target.title }
    logShareDialog('share_dialog_target_set', this.dialog)
  }

  async publish(): Promise<void> {
    const dialog = this.dialog
    const publication = dialog?.publication
    if (!dialog || !publication || publication.status.kind === 'pending' || this.busy) return
    this.busy = true
    try {
      await this.publishDialog(dialog)
    } finally {
      this.busy = false
    }
  }

  private async publishDialog(dialog: ShareDialogTarget): Promise<void> {
    const publication = dialog.publication
    if (!publication) return
    publication.status = { kind: 'pending' }
    try {
      const outcome = await this.publication.upload({
        serverId: publication.sourceServerId,
        resource: dialog.resource,
        organizationId: publication.organizationId,
      })
      if (this.dialog !== dialog) return
      if (outcome.kind !== 'committed') {
        publication.status = outcome
        return
      }
      await this.openList(outcome.cloudServerId, dialog)
    } catch (error) {
      if (this.dialog === dialog) publication.status = { kind: 'failed', error: error instanceof Error ? error.message : String(error) }
    }
  }

  memberLinkUrl(serverId: string, resource: ShareResource): string | null {
    const account = accountStore.state
    if (account.kind !== 'signed-in') return null
    if (isSolusApiId(serverId)) return appLinkUrl(account.consoleUrl, resource, serverId)
    const host = resource.kind === 'session' ? serversStore.hostFor(serverId) : null
    return host && 'installationId' in host && host.installationId ? appLinkUrl(account.consoleUrl, resource, host.installationId) : null
  }

  close(): void {
    this.dialog = null
  }

  async setEntries(serverId: string, request: ShareSetRequest): Promise<void> {
    await this.run(serverId, request.resource, () => serverConnections.apiFor(serverId).shareSet(request))
  }

  async setScope(serverId: string, list: ShareList, scope: ShareScope): Promise<void> {
    if (sameScope(scopeOf(list), scope)) return
    await this.setEntries(serverId, scopeRequestFor(scope, list))
  }

  async setPersonRole(serverId: string, list: ShareList, userId: string, role: ShareRole): Promise<void> {
    await this.setEntries(serverId, withPersonRole(list, userId, role))
  }

  async removePerson(serverId: string, list: ShareList, userId: string): Promise<void> {
    await this.setEntries(serverId, withoutPerson(list, userId))
  }

  async reviewLink(serverId: string, resource: ShareResource): Promise<string | null> {
    if (!isSolusApiId(serverId) && !(await this.loadLinkOrigin(serverId, resource))) return null
    const list = await this.load(serverId, resource, { force: true })
    if (!list) return null
    if (!list.link || list.link.role === 'viewer') await this.setLink(serverId, resource, 'commenter')
    const current = this.listFor(serverId, resource) ?? list
    const presentation = linkPresentation(current.link, this.linkContext(serverId, resource), true, resource)
    return presentation?.kind === 'url' ? presentation.url : null
  }

  async setLink(serverId: string, resource: ShareResource, role: ShareRole | null, regenerate = false): Promise<ShareLink | null> {
    let link: ShareLink | null = null
    await this.run(serverId, resource, async () => {
      link = await serverConnections.apiFor(serverId).shareSetLink({ resource, role, regenerate })
      const list = this.listFor(serverId, resource)
      return list ? { ...list, link } : null
    })
    return link
  }

  async setLinkAccess(serverId: string, list: ShareList, change: { actions?: SessionActionLeaf[]; expiresInMs?: number | null }): Promise<void> {
    const link = list.link
    if (!link) return
    await this.run(serverId, list.resource, async () => {
      const actions = change.actions ?? link.actions
      const request: ShareSetLinkRequest = { resource: list.resource, role: link.role }
      if (link.role === 'custom' && actions) request.actions = [...actions]
      if (change.expiresInMs !== undefined) request.expiresInMs = change.expiresInMs
      const next = await serverConnections.apiFor(serverId).shareSetLink(request)
      const current = this.listFor(serverId, list.resource)
      return current ? { ...current, link: next } : null
    })
  }

  private async run(serverId: string, resource: ShareResource, change: () => Promise<ShareList | null>): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      const list = await change()
      if (list) this.lists.set(listKey(serverId, resource), list)
      else await this.load(serverId, resource, { force: true })
    } catch (error) {
      toasts.error(error instanceof Error ? error.message : 'Could not change sharing')
    } finally {
      this.busy = false
    }
  }
}

export const sharesStore = new SharesStore()
provideResourceRoles(sharesStore)
