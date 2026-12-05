import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { createLogger } from '@solus/server/logger'
import type { AccountCipher } from './account/account-store'

const log = createLogger('main', 'local-owner-token')

const REFRESH_AFTER_MS = 7 * 24 * 60 * 60 * 1000

export interface LocalOwnerTokenDeps {
  file: string
  legacyFile: string
  cipher: AccountCipher
  issue: () => string
  issuedAt: (token: string) => number | null
  refresh: (token: string) => string | null
  now: () => number
}

export class LocalOwnerToken {
  private token: string | null = null

  constructor(private readonly deps: LocalOwnerTokenDeps) {
    if (existsSync(deps.legacyFile)) rmSync(deps.legacyFile, { force: true })
  }

  current(): string {
    const held = this.token ? this.accepted(this.token) : null
    if (held) return held
    const stored = this.load()
    const accepted = stored ? this.accepted(stored) : null
    if (accepted) return accepted
    return this.keep(this.deps.issue())
  }

  private accepted(token: string): string | null {
    const issuedAt = this.deps.issuedAt(token)
    if (issuedAt === null) return null
    if (this.deps.now() - issuedAt <= REFRESH_AFTER_MS) {
      this.token = token
      return token
    }
    return this.keep(this.deps.refresh(token) ?? token)
  }

  private keep(token: string): string {
    this.token = token
    if (!this.deps.cipher.isEncryptionAvailable()) return token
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
