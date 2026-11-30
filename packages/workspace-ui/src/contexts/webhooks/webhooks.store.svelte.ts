import { SvelteMap } from 'svelte/reactivity'
import type {
  HostWebhookSettings,
  HostWebhookSettingsPatch,
  Webhook,
  WebhookChangedEvent,
  WebhookCreateInput,
  WebhookDelivery,
  WebhookDeliverySummary,
  WebhookDryRunRequest,
  WebhookDryRunResult,
  WebhookUpdateInput,
  WebhookUrl,
  WebhookWithUrl,
} from '@solus/contracts/webhooks'
import { isSolusApiId } from '@solus/contracts/uplink'
import { sameHostPath } from '@solus/contracts/host-path'
import { serverConnections } from '@solus/client-core/server-connections'
import { upsertById } from '@solus/client-core/keep-equal'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { serversStore } from '../connections/servers.store.svelte'
import { copyText } from '../../lib/toasts'
import { organizationsStore } from '../../components/connections/organizations.store.svelte'
import type { WebhookRow } from '../../components/webhooks/lib/webhooks-view'

/**
 * Every webhook this client can see, read from each connected host and joined
 * into one list (docs/plans/webhooks.md §4). Each row names its host. A host
 * that is not ready has no rows here: the list never shows old rows as current.
 * `webhook.changed` and `webhook.delivery` keep the rows fresh, and a reconnect
 * reads the host again.
 */

/** `unavailable`: the host answered with an error, for example an older host without webhooks. */
export type WebhookHostStatus = 'loading' | 'ready' | 'unavailable'

export interface WebhookHost {
  serverId: string
  label: string
  /** The host is ready, so its rows are current. */
  connected: boolean
  status: WebhookHostStatus | null
}

/** The newest deliveries of one webhook that the detail view reads. */
const DELIVERY_PAGE = 200

function webhookKey(serverId: string, webhookId: string): string {
  return `${serverId}\n${webhookId}`
}

/** A read, split: the URLs hold the token, so they are kept apart from the row. */
interface WebhookRead {
  webhook: Webhook
  urls: WebhookUrl[] | null
}

function withoutUrls(webhook: Webhook | WebhookWithUrl): WebhookRead {
  if (!('urls' in webhook)) return { webhook, urls: null }
  const { urls, ...rest } = webhook
  return { webhook: rest, urls }
}

class WebhooksStore {
  /** Keyed by host and webhook id: two hosts can hold the same id. */
  readonly entries = new SvelteMap<string, WebhookRow>()
  readonly hostStatus = new SvelteMap<string, WebhookHostStatus>()
  readonly hostSettings = new SvelteMap<string, HostWebhookSettings>()
  /** The URLs of each webhook this person owns, one for each host address, from a read; never from the list. */
  readonly urls = new SvelteMap<string, WebhookUrl[]>()
  /** Whether this person owns the webhook, from the last read. */
  readonly owned = new SvelteMap<string, boolean>()
  /** Newest first, for each webhook whose deliveries a view loaded. */
  readonly deliveries = new SvelteMap<string, WebhookDeliverySummary[]>()
  private revision = 0
  private readonly revisions = new Map<string, number>()
  private readonly rowReads = new Map<string, Promise<void>>()
  private watchCount = 0
  private stopWatching: (() => void) | null = null
  /** Hosts whose webhook settings a view shows (`showSettings`). */
  private readonly settingsShown = new Set<string>()

  /** Surfaces that show webhooks hold one shared watch over every host. */
  watch(): () => void {
    if (this.watchCount++ === 0) {
      const stopChanged = subscribeAllHosts('webhook.changed', (serverId, event) => this.applyChange(serverId, event))
      const stopDelivery = subscribeAllHosts('webhook.delivery', (serverId, delivery) => this.applyDelivery(serverId, delivery))
      const stopReadiness = serverConnections.onReadinessChange((serverId, status) => {
        if (isSolusApiId(serverId)) return
        if (status === 'ready') void this.load(serverId)
        else this.forgetHost(serverId)
      })
      this.stopWatching = () => { stopChanged(); stopDelivery(); stopReadiness() }
      for (const serverId of this.machineIds()) {
        if (serverConnections.readinessFor(serverId).readiness === 'ready') void this.load(serverId)
      }
    }
    return () => {
      if (--this.watchCount > 0) return
      this.stopWatching?.()
      this.stopWatching = null
    }
  }

  private machineIds(): string[] {
    return serverConnections.serverIds().filter((serverId) => !isSolusApiId(serverId))
  }

  /** The machines this client holds, with whether their rows are current. */
  get hosts(): WebhookHost[] {
    void serversStore.servers
    return this.machineIds().map((serverId) => ({
      serverId,
      label: serversStore.hostFor(serverId)?.label ?? serverConnections.connectionFor(serverId)?.target.label ?? serverId,
      connected: serversStore.readinessFor(serverId).readiness === 'ready',
      status: this.hostStatus.get(serverId) ?? null,
    }))
  }

  /** Every row, sorted by name, then by host. */
  get rows(): WebhookRow[] {
    return [...this.entries.values()].sort((a, b) => a.webhook.name.localeCompare(b.webhook.name) || a.serverId.localeCompare(b.serverId))
  }

  rowsForProject(serverId: string, projectPath: string): WebhookRow[] {
    return this.rows.filter((row) => row.serverId === serverId && row.webhook.project !== null && sameHostPath(row.webhook.project, projectPath))
  }

  get(serverId: string, webhookId: string): WebhookRow | undefined {
    return this.entries.get(webhookKey(serverId, webhookId))
  }

  urlsFor(serverId: string, webhookId: string): WebhookUrl[] | null {
    return this.urls.get(webhookKey(serverId, webhookId)) ?? null
  }

  isOwner(serverId: string, webhookId: string): boolean {
    return this.owned.get(webhookKey(serverId, webhookId)) === true
  }

  deliveriesFor(serverId: string, webhookId: string): WebhookDeliverySummary[] | undefined {
    return this.deliveries.get(webhookKey(serverId, webhookId))
  }

  /** The webhooks of one host that take Solus Cloud: the senders that need a new URL after an unlink (plan §2.2). */
  cloudUrlCount(serverId: string): number {
    let count = 0
    for (const row of this.entries.values()) if (row.serverId === serverId && row.webhook.reach !== 'none' && row.webhook.addresses.includes('solus')) count++
    return count
  }

  /** A view shows the host's webhook settings: read them now, and with every load. */
  showSettings(serverId: string): void {
    if (this.settingsShown.has(serverId)) return
    this.settingsShown.add(serverId)
    if (!this.hostSettings.has(serverId) && serverConnections.readinessFor(serverId).readiness === 'ready') void this.load(serverId)
  }

  /**
   * Read one host's list, and replace its rows. Its settings are read too
   * when something shows them: a settings view, or a row's reachability text.
   * A host with no webhooks and no settings view, the usual one at startup,
   * costs one read.
   */
  async load(serverId: string): Promise<void> {
    const startedRevision = this.revision
    if (!this.hostStatus.has(serverId)) this.hostStatus.set(serverId, 'loading')
    try {
      const api = serverConnections.apiFor(serverId)
      const readsSettings = this.settingsShown.has(serverId) || this.hostSettings.has(serverId)
      const [list, answeredSettings] = await Promise.all([api.webhookList(), readsSettings ? api.hostWebhookSettingsRead() : null])
      const settings = answeredSettings ?? (list.length > 0 ? await api.hostWebhookSettingsRead() : null)
      if (serverConnections.readinessFor(serverId).readiness !== 'ready') return
      if (settings) {
        this.hostSettings.set(serverId, settings)
        // The reachability text names a personal computer: its kind is in the host's standing.
        if (settings.linked && !organizationsStore.statusFor(serverId)) void organizationsStore.refresh(serverId)
      }
      const liveKeys = new Set<string>()
      for (const webhook of list) {
        const key = webhookKey(serverId, webhook.id)
        liveKeys.add(key)
        if ((this.revisions.get(key) ?? 0) > startedRevision) continue
        this.entries.set(key, { serverId, webhook })
      }
      for (const [key, row] of this.entries) {
        if (row.serverId !== serverId || liveKeys.has(key)) continue
        if ((this.revisions.get(key) ?? 0) > startedRevision) continue
        this.dropRow(key)
      }
      this.hostStatus.set(serverId, 'ready')
    } catch (error) {
      console.error('webhook list host load failed', serverId, error)
      this.hostStatus.set(serverId, 'unavailable')
    }
  }

  /** A host that went away: its rows are no longer current, so they go. */
  private forgetHost(serverId: string): void {
    this.hostStatus.delete(serverId)
    for (const [key, row] of this.entries) if (row.serverId === serverId) this.dropRow(key)
  }

  private dropRow(key: string): void {
    this.entries.delete(key)
    this.urls.delete(key)
    this.owned.delete(key)
    this.deliveries.delete(key)
  }

  private put(serverId: string, read: Webhook | WebhookWithUrl): Webhook {
    const key = webhookKey(serverId, read.id)
    const { webhook, urls } = withoutUrls(read)
    this.revisions.set(key, ++this.revision)
    this.entries.set(key, { serverId, webhook })
    if (urls) {
      this.urls.set(key, urls)
      this.owned.set(key, true)
    }
    return webhook
  }

  applyChange(serverId: string, event: WebhookChangedEvent): void {
    if (event.kind === 'deleted') {
      const key = webhookKey(serverId, event.webhookId)
      this.revisions.set(key, ++this.revision)
      this.dropRow(key)
      return
    }
    // A host change (a link, an address) changes the URLs: read them again for their owner.
    const key = webhookKey(serverId, event.webhook.id)
    const reachBefore = this.entries.get(key)?.webhook.reach
    this.put(serverId, event.webhook)
    if (this.urls.has(key) && reachBefore !== event.webhook.reach) void this.read(serverId, event.webhook.id)
  }

  /** A delivery changes the row's last delivery and count: read the row again, once at a time. */
  applyDelivery(serverId: string, delivery: WebhookDeliverySummary): void {
    const key = webhookKey(serverId, delivery.webhookId)
    const list = this.deliveries.get(key)
    // A SvelteMap value is not deeply reactive, so the list is set again. It holds at most one page.
    if (list) this.deliveries.set(key, upsertById(list, delivery, 'start'))
    if (!this.entries.has(key) || this.rowReads.has(key)) return
    const read = this.read(serverId, delivery.webhookId).finally(() => this.rowReads.delete(key))
    this.rowReads.set(key, read)
  }

  async read(serverId: string, webhookId: string): Promise<void> {
    const key = webhookKey(serverId, webhookId)
    const read = await serverConnections.apiFor(serverId).webhookRead(webhookId)
    if (!read) {
      this.revisions.set(key, ++this.revision)
      this.dropRow(key)
      return
    }
    this.put(serverId, read)
    this.owned.set(key, 'urls' in read)
    if (!('urls' in read)) this.urls.delete(key)
  }

  async create(serverId: string, input: WebhookCreateInput): Promise<Webhook> {
    return this.put(serverId, await serverConnections.apiFor(serverId).webhookCreate(input))
  }

  async update(serverId: string, webhookId: string, patch: WebhookUpdateInput): Promise<void> {
    const updated = await serverConnections.apiFor(serverId).webhookUpdate(webhookId, patch)
    if (updated) this.put(serverId, updated)
  }

  /** Copy one of the webhook's URLs, then tell the host, so the editor stops marking it as changed. */
  async copyUrl(serverId: string, webhookId: string, url: string): Promise<void> {
    await copyText(url)
    await this.update(serverId, webhookId, { copiedUrl: url })
  }

  async rotate(serverId: string, webhookId: string): Promise<void> {
    const rotated = await serverConnections.apiFor(serverId).webhookRotate(webhookId)
    if (rotated) this.put(serverId, rotated)
  }

  async remove(serverId: string, webhookId: string): Promise<void> {
    const key = webhookKey(serverId, webhookId)
    if (!(await serverConnections.apiFor(serverId).webhookDelete(webhookId))) return
    this.revisions.set(key, ++this.revision)
    this.dropRow(key)
  }

  async loadDeliveries(serverId: string, webhookId: string): Promise<void> {
    const list = await serverConnections.apiFor(serverId).webhookListDeliveries(webhookId, { limit: DELIVERY_PAGE })
    this.deliveries.set(webhookKey(serverId, webhookId), list)
  }

  /** One delivery with its request and action results. Read when the detail opens; not kept. */
  readDelivery(serverId: string, webhookId: string, deliveryId: string): Promise<WebhookDelivery | null> {
    return serverConnections.apiFor(serverId).webhookReadDelivery(webhookId, deliveryId)
  }

  async replay(serverId: string, webhookId: string, deliveryId: string, actionId?: string): Promise<void> {
    const summary = await serverConnections.apiFor(serverId).webhookReplay(webhookId, deliveryId, actionId)
    this.applyDelivery(serverId, summary)
  }

  /** Sends a signed test request through the receiver. Answers the delivery, so a view can open it. */
  async sendTest(serverId: string, webhookId: string): Promise<WebhookDeliverySummary> {
    const summary = await serverConnections.apiFor(serverId).webhookSendTest(webhookId)
    this.applyDelivery(serverId, summary)
    return summary
  }

  /** Starts nothing and stores nothing (plan §3.3). */
  dryRun(serverId: string, request: WebhookDryRunRequest): Promise<WebhookDryRunResult> {
    return serverConnections.apiFor(serverId).webhookDryRun(request)
  }

  /** A new public URL or hold setting can change every URL of the host: read its list again. */
  async saveHostSettings(serverId: string, patch: HostWebhookSettingsPatch): Promise<void> {
    this.hostSettings.set(serverId, await serverConnections.apiFor(serverId).hostWebhookSettingsUpdate(patch))
    await this.load(serverId)
  }
}

export const webhooksStore = new WebhooksStore()
