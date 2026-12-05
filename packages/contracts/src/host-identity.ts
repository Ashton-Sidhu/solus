import { z } from 'zod'


export const hostIdentityKeySchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/)

export const healthProofSchema = z.object({ signature: z.string().min(1) })
export type HealthProof = z.infer<typeof healthProofSchema>

export function newHealthNonce(): string {
  return toBase64Url(globalThis.crypto.getRandomValues(new Uint8Array(16)))
}

export function hostProofMessage(nonce: string, installationId: string): Uint8Array {
  return new TextEncoder().encode(`solus-host-proof:v1\n${nonce}\n${installationId}`)
}

export function routeNeedsProof(route: { url: string; source?: string }): boolean {
  return route.source === 'user' || (route.url.startsWith('http:') && route.source !== 'page')
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromBase64Url(value: string): Uint8Array {
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}
