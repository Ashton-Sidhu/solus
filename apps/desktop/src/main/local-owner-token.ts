import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { createLogger } from '@solus/server/logger'
import type { AccountCipher } from './account/account-store'

const log = createLogger('main', 'local-owner-token')

export class LocalOwnerToken {
  private token: string | null = null
  private pending: Promise<string> | null = null

  constructor(private readonly deps: {
    file: string
    cipher: AccountCipher
    accept: (token: string) => string | null | Promise<string | null>
    issue: () => string | Promise<string>
  }) {}

  current(): Promise<string> {
    this.pending ??= this.resolve().finally(() => { this.pending = null })
    return this.pending
  }

  private async resolve(): Promise<string> {
    const previous = this.token ?? this.load()
    const accepted = previous ? await this.deps.accept(previous) : null
    const token = accepted ?? await this.deps.issue()
    this.token = token
    if (token === previous || !this.deps.cipher.isEncryptionAvailable()) return token
    try {
      mkdirSync(dirname(this.deps.file), { recursive: true })
      writeFileSync(this.deps.file, this.deps.cipher.encryptString(token), { mode: 0o600 })
    } catch (error) {
      log.warn('local_session_token_persist_failed', { error: error instanceof Error ? error.message : String(error) })
    }
    return token
  }

  private load(): string | null {
    if (!this.deps.cipher.isEncryptionAvailable() || !existsSync(this.deps.file)) return null
    try {
      return this.deps.cipher.decryptString(readFileSync(this.deps.file))
    } catch {
      return null
    }
  }
}
