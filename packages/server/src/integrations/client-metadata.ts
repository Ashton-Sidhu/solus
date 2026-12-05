import { clientMetadataDocumentSchema, namesItsUrl, SOLUS_CLIENT_ID_URL, type ClientMetadataDocument } from '@solus/contracts/integrations/client-metadata-document'
import { createLogger } from '../logger'

const log = createLogger('integrations', 'client-metadata.ts')


const FETCH_TIMEOUT_MS = 5_000
const FRESH_MS = 60 * 60 * 1000
const STALE_LIMIT_MS = 24 * 60 * 60 * 1000
const RETRY_MS = 5 * 60 * 1000

export class PublishedClientMetadata {
  private confirmed: { document: ClientMetadataDocument; readAt: number } | null = null
  private failedAt: number | null = null
  private pending: Promise<ClientMetadataDocument | null> | null = null

  constructor(private readonly deps: { fetch?: typeof fetch; now?: () => number } = {}) {}

  get url(): string {
    return process.env.SOLUS_OAUTH_CLIENT_METADATA_URL || SOLUS_CLIENT_ID_URL
  }

  async current(): Promise<ClientMetadataDocument | null> {
    const now = this.now()
    const copy = this.copyFor(this.url)
    if (copy && now - copy.readAt < FRESH_MS) return copy.document
    if (this.failedAt !== null && now - this.failedAt < RETRY_MS) return this.usable(now)
    this.pending ??= this.read().finally(() => { this.pending = null })
    return this.pending
  }

  private async read(): Promise<ClientMetadataDocument | null> {
    const url = this.url
    try {
      const response = await (this.deps.fetch ?? fetch)(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { accept: 'application/json' },
      })
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => undefined)
        throw new Error(`status ${response.status}`)
      }
      const parsed = clientMetadataDocumentSchema.safeParse(await response.json().catch(() => undefined))
      if (!parsed.success || !namesItsUrl(parsed.data, url)) throw new Error('not a valid document for its URL')
      this.confirmed = { document: parsed.data, readAt: this.now() }
      this.failedAt = null
      return parsed.data
    } catch (error) {
      this.failedAt = this.now()
      const kept = this.usable(this.failedAt)
      log.warn('client_metadata_unconfirmed', { error: error instanceof Error ? error.message : String(error), keptCopy: kept !== null })
      return kept
    }
  }

  private usable(now: number): ClientMetadataDocument | null {
    const copy = this.copyFor(this.url)
    return copy && now - copy.readAt < STALE_LIMIT_MS ? copy.document : null
  }

  private copyFor(url: string): { document: ClientMetadataDocument; readAt: number } | null {
    return this.confirmed?.document.client_id === url ? this.confirmed : null
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }
}
