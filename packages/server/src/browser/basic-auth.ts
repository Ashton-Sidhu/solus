import { randomUUID } from 'node:crypto'
import { matchesGlob } from 'node:path'
import { z } from 'zod'
import type { BrowserBasicAuthAnswer, BrowserBasicAuthChallenge } from '@solus/contracts/browser-types'
import { cutText } from '@solus/contracts/text-cut'

const CHALLENGE_TIMEOUT_MS = 60_000

export const authFrameTreeSchema = z.object({ frameTree: z.object({ frame: z.object({ id: z.string() }) }) })
const authRequestPausedSchema = z.object({ requestId: z.string(), frameId: z.string(), networkId: z.string().optional() })
const authNavigationSchema = z.object({ frameId: z.string(), navigationType: z.string() })
const authRequiredSchema = z.object({
  requestId: z.string(),
  frameId: z.string(),
  resourceType: z.string(),
  request: z.object({ url: z.string() }),
  authChallenge: z.object({ source: z.string().optional(), scheme: z.string(), origin: z.string(), realm: z.string() }),
})

type AuthResponse = { response: 'CancelAuth' | 'Default' } | {
  response: 'ProvideCredentials'; username: string; password: string
}
export type BasicAuthCommandParams =
  | { patterns: [{ resourceType: 'Document' }]; handleAuthRequests: true }
  | { requestId: string; authChallengeResponse?: AuthResponse }

export type BasicAuthCdpEvent = 'Fetch.requestPaused' | 'Fetch.authRequired' | 'Page.frameStartedNavigating'
export type BasicAuthEventParams =
  | z.input<typeof authRequestPausedSchema>
  | z.input<typeof authNavigationSchema>
  | z.input<typeof authRequiredSchema>

/** Playwright's raw protocol and channel diagnostics can print command arguments. */
export function playwrightLogsProtocol(debug: string): boolean {
  const patterns = debug.split(/[\s,]+/).filter(Boolean)
  return ['pw:protocol', 'pw:channel', 'pw:server:channel'].some((name) =>
    patterns.some((pattern) => !pattern.startsWith('-') && matchesGlob(name, pattern)) &&
    !patterns.some((pattern) => pattern.startsWith('-') && matchesGlob(name, pattern.slice(1))))
}

/** A Chromium request can wait for a person without holding the registry's driver queue. */
export class BrowserBasicAuth {
  frameId: string | undefined
  listener: ((open: BrowserBasicAuthChallenge | null) => void) | undefined
  private request: { requestId: string; networkId?: string } | undefined
  private pending: { requestId: string; challenge: BrowserBasicAuthChallenge; timer: NodeJS.Timeout } | undefined
  private readonly waiters = new Set<() => void>()

  constructor(private readonly send: (method: string, params: BasicAuthCommandParams) => Promise<void>) {}

  get challenge(): BrowserBasicAuthChallenge | null {
    return this.pending?.challenge ?? null
  }

  async duringNavigation(start: () => Promise<void>): Promise<void> {
    let notify = () => {}
    const challenged = new Promise<void>((resolve) => { notify = resolve })
    this.waiters.add(notify)
    try {
      await Promise.race([start(), challenged])
    } finally {
      this.waiters.delete(notify)
    }
  }

  requestPaused = (params: BasicAuthEventParams): void => {
    const event = authRequestPausedSchema.safeParse(params)
    if (!event.success) return
    const { requestId, frameId, networkId } = event.data
    if (frameId === this.frameId) this.request = { requestId, networkId }
    void this.send('Fetch.continueRequest', { requestId }).catch(() => {})
  }

  authRequired = (params: BasicAuthEventParams): void => {
    const event = authRequiredSchema.safeParse(params)
    if (!event.success) return
    const { requestId, frameId, resourceType, request, authChallenge } = event.data
    const url = URL.parse(request.url)
    if (frameId !== this.frameId || resourceType !== 'Document' || authChallenge.source !== 'Server' ||
        authChallenge.scheme.toLowerCase() !== 'basic' || (url?.protocol !== 'http:' && url?.protocol !== 'https:') ||
        URL.parse(authChallenge.origin)?.origin !== url.origin) {
      void this.respond(requestId, { response: 'Default' })
      return
    }
    if (this.request?.requestId !== requestId || this.pending) {
      void this.respond(requestId, { response: 'CancelAuth' })
      return
    }

    const challenge = {
      id: randomUUID(), origin: url.origin, realm: cutText(authChallenge.realm, 200), expiresAt: Date.now() + CHALLENGE_TIMEOUT_MS,
    }
    const timer = setTimeout(() => void this.cancel(), CHALLENGE_TIMEOUT_MS)
    timer.unref()
    this.pending = { requestId, challenge, timer }
    this.listener?.(challenge)
    for (const release of this.waiters) release()
  }

  navigationStarted = (params: BasicAuthEventParams): void => {
    const event = authNavigationSchema.safeParse(params)
    if (!event.success || event.data.frameId !== this.frameId) return
    if (event.data.navigationType === 'sameDocument' || event.data.navigationType === 'historySameDocument') return
    this.invalidateNavigation()
  }

  invalidateNavigation(): void {
    this.request = undefined
    this.clear()
  }

  loadingFailed(networkId: string | undefined): void {
    if (!networkId || networkId !== this.request?.networkId) return
    if (this.pending?.requestId === this.request.requestId) this.clear()
    this.request = undefined
  }

  async answer({ id, origin, credentials }: BrowserBasicAuthAnswer): Promise<boolean> {
    const pending = this.pending
    if (!pending || pending.challenge.id !== id || pending.challenge.origin !== origin) return false
    if (Date.now() >= pending.challenge.expiresAt) {
      await this.cancel()
      return false
    }
    this.clear()
    return this.respond(pending.requestId, credentials === null
      ? { response: 'CancelAuth' }
      : { response: 'ProvideCredentials', ...credentials })
  }

  async cancel(): Promise<void> {
    const pending = this.pending
    if (!pending) return
    this.clear()
    await this.respond(pending.requestId, { response: 'CancelAuth' })
  }

  private clear(): void {
    if (!this.pending) return
    clearTimeout(this.pending.timer)
    this.pending = undefined
    this.listener?.(null)
  }

  private async respond(requestId: string, authChallengeResponse: AuthResponse): Promise<boolean> {
    try {
      await this.send('Fetch.continueWithAuth', { requestId, authChallengeResponse })
      return true
    } catch {
      // Protocol errors for this command must never cross into RPC errors or logs.
      return false
    }
  }
}
