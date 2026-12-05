import { storedGrantSchema, type StoredGrant, type TokenStore } from '@solus/client-core/oauth-session'
import type { SecretStore } from '../../platform/ports'

export const ACCOUNT_GRANT_KEY = 'solus.mobile.account'

export class KeychainTokenStore implements TokenStore {
  private grant: StoredGrant | null = null
  private writes: Promise<void> = Promise.resolve()

  constructor(
    private readonly secrets: SecretStore,
    private readonly onWriteFailed: (error: unknown) => void = () => {},
  ) {}

  async read(): Promise<void> {
    const raw = await this.secrets.get(ACCOUNT_GRANT_KEY)
    if (!raw) return
    const parsed = storedGrantSchema.safeParse(parseJson(raw))
    if (parsed.success) this.grant = parsed.data
    else await this.secrets.delete(ACCOUNT_GRANT_KEY)
  }

  load(): StoredGrant | null {
    return this.grant
  }

  save(grant: StoredGrant): void {
    this.grant = grant
    this.write(() => this.secrets.set(ACCOUNT_GRANT_KEY, JSON.stringify(grant)))
  }

  clear(): void {
    this.grant = null
    this.write(() => this.secrets.delete(ACCOUNT_GRANT_KEY))
  }

  written(): Promise<void> {
    return this.writes
  }

  private write(operation: () => Promise<void>): void {
    this.writes = this.writes.then(operation).catch(this.onWriteFailed)
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
