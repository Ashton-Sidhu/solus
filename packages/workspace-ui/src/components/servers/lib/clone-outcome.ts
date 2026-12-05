import type { CloneAuth } from '@solus/contracts/types'

export type CloneFailure =
  | { kind: 'auth'; title: string; detail: string }
  | { kind: 'occupied'; title: string; detail: string }
  | { kind: 'other'; title: string; detail: string }

const OCCUPIED_RE = /already exists and is not empty/i

const AUTH_PATTERNS = [
  /authentication failed/i,
  /could not read username/i,
  /could not read password/i,
  /permission denied \(publickey\)/i,
  /repository not found/i,
  /access denied/i,
  /terminal prompts disabled/i,
]

export function classifyCloneFailure(message: string, hostLabel: string): CloneFailure {
  const host = hostLabel || 'This host'
  if (OCCUPIED_RE.test(message)) {
    return {
      kind: 'occupied',
      title: `${host} already has a folder here`,
      detail: message,
    }
  }
  if (AUTH_PATTERNS.some((pattern) => pattern.test(message))) {
    return {
      kind: 'auth',
      title: `${host} can’t read this repo yet`,
      detail: message,
    }
  }
  return { kind: 'other', title: `Couldn’t clone onto ${host}`, detail: message }
}

export function pushCapabilityNote(auth: CloneAuth, hostLabel: string): string | null {
  if (auth !== 'anonymous') return null
  return `${hostLabel || 'This host'} can read this repo but can’t push yet.`
}
