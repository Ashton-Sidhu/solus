import type { HostRoute, RouteKind } from '@solus/contracts/host-routes'
import { failureText } from './host-unreachable'


const CHECK_TIMEOUT_MS = 5_000

export type AddressAnswer =
  | { kind: 'status'; status: number }
  | { kind: 'opaque' }
  | { kind: 'no-answer'; error?: string }
  | { kind: 'timeout' }

export type RouteAnswer =
  | { kind: 'host' }
  | { kind: 'unproven' }
  | AddressAnswer

export type AddressReader = (url: string, signal: AbortSignal) => Promise<AddressAnswer>

export function routeAnswerText(answer: RouteAnswer): string {
  switch (answer.kind) {
    case 'host': return 'It answers /health and proves its identity'
    case 'unproven': return 'It answers /health but does not prove its identity'
    case 'status': return `HTTP ${answer.status}`
    case 'opaque': return 'Something answered, but this app cannot read the answer'
    case 'no-answer': return answer.error ? `No answer: ${answer.error}` : 'No answer from this device'
    case 'timeout': return 'No answer in time from this device'
  }
}

export interface HostConnectionCheck {
  at: number
  isDeviceOffline: boolean
  cloud: AddressAnswer | null
  routes: readonly { kind: RouteKind; url: string; answer: RouteAnswer }[]
}

export async function readAddress(fetchImpl: typeof fetch, url: string, signal: AbortSignal): Promise<AddressAnswer> {
  let error: string | undefined
  try {
    return { kind: 'status', status: (await fetchImpl(url, { signal })).status }
  } catch (failure) {
    if (signal.aborted) return { kind: 'timeout' }
    error = failure instanceof Error ? failureText(failure) : String(failure)
  }
  try {
    await fetchImpl(url, { signal, mode: 'no-cors' })
    return { kind: 'opaque' }
  } catch {
    return signal.aborted ? { kind: 'timeout' } : error ? { kind: 'no-answer', error } : { kind: 'no-answer' }
  }
}

async function readRoute(
  read: AddressReader,
  url: string,
  answersAsHost: (url: string, signal: AbortSignal) => Promise<boolean>,
  signal: AbortSignal,
): Promise<RouteAnswer> {
  const answer = await read(`${url}/health`, signal)
  if (answer.kind !== 'status' || answer.status !== 200) return answer
  return (await answersAsHost(url, signal).catch(() => false)) ? { kind: 'host' } : { kind: 'unproven' }
}

export interface ConnectionCheckInput {
  routes: readonly HostRoute[]
  cloudUrl: string | null
  answersAsHost: (url: string, signal: AbortSignal) => Promise<boolean>
  fetchImpl: typeof fetch
  readAddress?: AddressReader
  now?: () => number
}

export async function runConnectionCheck(input: ConnectionCheckInput): Promise<HostConnectionCheck> {
  const { routes, cloudUrl, answersAsHost, fetchImpl } = input
  const read: AddressReader = input.readAddress ?? ((url, signal) => readAddress(fetchImpl, url, signal))
  const signal = () => AbortSignal.timeout(CHECK_TIMEOUT_MS)
  const [cloud, answers] = await Promise.all([
    cloudUrl ? read(`${cloudUrl}/.well-known/openid-configuration`, signal()) : null,
    Promise.all(routes.map((route) => readRoute(read, route.url, answersAsHost, signal()))),
  ])
  return {
    at: (input.now ?? Date.now)(),
    isDeviceOffline: globalThis.navigator?.onLine === false,
    cloud,
    routes: routes.map((route, index) => ({ kind: route.kind, url: route.url, answer: answers[index]! })),
  }
}
