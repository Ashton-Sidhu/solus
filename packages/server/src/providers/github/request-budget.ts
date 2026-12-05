import { AsyncLocalStorage } from 'node:async_hooks'
import { GitHubRateLimitedError } from './rate-limit'

const RESERVE_RATIO = 0.1
const CONCURRENT_REQUESTS = 8

const background = new AsyncLocalStorage<true>()

export function asBackgroundWork<Result>(work: () => Promise<Result>): Promise<Result> {
  return background.run(true, work)
}

export function isBackgroundWork(): boolean {
  return background.getStore() === true
}

interface Quota {
  limit: number
  remaining: number
  resetAt: number
}

export class RequestBudget {
  private readonly quotas = new Map<string, Quota>()

  constructor(private readonly now: () => number = Date.now, private readonly send?: typeof fetch) {}

  readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const response = await (this.send ?? globalThis.fetch)(input, init)
    this.observe(response.headers)
    return response
  }

  observe(headers: Headers): void {
    const resource = headers.get('x-ratelimit-resource')
    const limit = Number(headers.get('x-ratelimit-limit'))
    const remaining = Number(headers.get('x-ratelimit-remaining'))
    const resetAt = Number(headers.get('x-ratelimit-reset')) * 1000
    if (!resource || !(limit > 0) || !Number.isFinite(remaining) || !(resetAt > 0)) return
    const known = this.quotas.get(resource)
    if (known && (resetAt < known.resetAt || (resetAt === known.resetAt && remaining > known.remaining))) return
    this.quotas.set(resource, { limit, remaining, resetAt })
  }

  admit(resource: string): void {
    if (!background.getStore()) return
    const quota = this.quotas.get(resource)
    if (!quota || quota.resetAt <= this.now()) return
    if (quota.remaining < quota.limit * RESERVE_RATIO) throw new GitHubRateLimitedError(quota.resetAt)
  }
}

export function restResourceOf(url: string): string {
  return /\/search\//.test(url) ? 'search' : 'core'
}

let activeRequests = 0
const waitingRequests: Array<() => void> = []

export async function withRequestSlot<Result>(send: () => Promise<Result>): Promise<Result> {
  if (activeRequests >= CONCURRENT_REQUESTS) await new Promise<void>((resolve) => waitingRequests.push(resolve))
  else activeRequests++
  try {
    return await send()
  } finally {
    const next = waitingRequests.shift()
    if (next) next()
    else activeRequests--
  }
}
