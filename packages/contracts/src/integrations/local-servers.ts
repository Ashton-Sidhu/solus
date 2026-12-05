import { isLoopbackHostname } from '../integration-types'


export interface FoundPortPlace {
  kind: 'port'
  runningServerId: string
  endpointId: string
  port: number
  processName: string
  checkout?: string
  serverInfo?: { name: string; title?: string; version?: string }
  startedBySessionId?: string
}

export type FoundPortScan = { state: 'ready' } | { state: 'unavailable'; reason: string }

export type IntegrationReachable = 'running' | 'not-running' | 'unknown'

export function loopbackServerPort(address: string): number | null {
  if (!URL.canParse(address)) return null
  const url = new URL(address)
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !isLoopbackHostname(url.hostname)) return null
  return Number(url.port) || (url.protocol === 'https:' ? 443 : 80)
}
