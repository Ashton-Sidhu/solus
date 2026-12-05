import { pairQrSvgPath, type PairQrSvgPath } from './qrcode'


export const COPIED_VALUE_TITLES = {
  address: 'MCP address',
  message: 'Message',
  code: 'Pairing code',
  command: 'Command',
} as const

export type CopiedValueKind = keyof typeof COPIED_VALUE_TITLES

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '[::1]', '0.0.0.0'])

export function isLoopbackUrl(value: string): boolean {
  if (!URL.canParse(value)) return false
  const { hostname } = new URL(value)
  return LOOPBACK_HOSTS.has(hostname) || hostname.endsWith('.localhost') || /^127(\.\d{1,3}){3}$/.test(hostname)
}

export function copiedValueQr(value: string): string | null {
  if (!URL.canParse(value) || /\s/.test(value)) return null
  return isLoopbackUrl(value) ? null : value
}

export function qrDrawing(value: string): PairQrSvgPath | null {
  try {
    return pairQrSvgPath(value)
  } catch {
    return null
  }
}
