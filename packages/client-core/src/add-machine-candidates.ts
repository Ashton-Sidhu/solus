import type { AddMachineAsk, AddMachineWay } from '@solus/contracts/add-machine'
import type { SshTargetCandidate } from '@solus/contracts/remote-machines'
import type { HostOperatingSystem } from '@solus/contracts/types'


export interface ReachableMachine {
  serverId: string
  label: string
  url?: string
  canMint: boolean
  os?: HostOperatingSystem
}

export interface NearbyMachine {
  label: string
  url: string
  os?: HostOperatingSystem
}

export interface AddMachineSources {
  reachable: readonly ReachableMachine[]
  ssh: readonly SshTargetCandidate[]
  nearby: readonly NearbyMachine[]
}

export interface AddMachineCandidate {
  key: string
  label: string
  detail: string
  way: Exclude<AddMachineWay, 'approve'>
  minted: boolean
  url?: string
  sshTarget?: string
  serverId?: string
  isMatch: boolean
  os?: HostOperatingSystem
}

const COMMON_WORDS = new Set(['my', 'the', 'machine', 'computer', 'host', 'server', 'box', 'pc', 'at', 'on', 'to', 'this', 'that', 'link', 'add', 'pair', 'connect', 'with'])

function hostOf(value: string | undefined): string | null {
  if (!value) return null
  try {
    return new URL(/^[a-z]+:\/\//i.test(value) ? value : `http://${value}`).hostname.toLowerCase()
  } catch {
    return null
  }
}

function sshHostOf(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' && parsed.hostname ? parsed.hostname : null
  } catch {
    return null
  }
}

function foundRow(row: AddMachineCandidate): AddMachineCandidate {
  const host = row.minted || !row.url ? null : sshHostOf(row.url)
  return host ? { ...row, sshTarget: host } : row
}

export function sshUserOf(target: string): string {
  return /^([^@]*)@/.exec(target.trim())?.[1] ?? ''
}

export function withSshUser(target: string, user: string): string {
  const destination = target.trim().replace(/^[^@]*@/, '')
  return user.trim() ? `${user.trim()}@${destination}` : destination
}

export function userOfHome(homePath: string | undefined): string {
  return homePath?.split(/[\\/]/).filter(Boolean).at(-1) ?? ''
}

export function sshUnreachableReason(message: string): string | null {
  return /connection refused|connection timed out|operation timed out|no route to host|network is unreachable|could not resolve hostname/i.exec(message)?.[0].toLowerCase() ?? null
}

function hintWords(hint: string | undefined): string[] {
  return (hint ?? '').toLowerCase().split(/[^a-z0-9.]+/).filter((word) => word.length >= 3 && !COMMON_WORDS.has(word))
}

function sshAlias(target: string): string {
  return target.replace(/^[^@]*@/, '').replace(/:\d+$/, '')
}

function sshRowName(target: SshTargetCandidate): string {
  return target.hostName ? sshAlias(target.target) : target.label
}

function sshRowDetail(target: SshTargetCandidate): string {
  if (!target.hostName) return target.target
  const user = /^[^@]*@/.exec(target.target)?.[0] ?? ''
  const port = /:\d+$/.exec(target.target)?.[0] ?? ''
  return `${user}${target.hostName}${port}`
}

export function otherMachineWay(typed: string): 'ssh' | 'address' {
  const text = typed.trim()
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return 'address'
  if (!text.includes('@') && /:\d+$/.test(text)) return 'address'
  return 'ssh'
}

function orderOf(candidate: AddMachineCandidate): number {
  if (candidate.minted) return 0
  return candidate.way === 'code' ? 1 : candidate.way === 'ssh' ? 2 : 3
}

function mergedRow(held: AddMachineCandidate, candidate: AddMachineCandidate): AddMachineCandidate {
  const [best, other] = orderOf(candidate) < orderOf(held) ? [candidate, held] : [held, candidate]
  const merged = { ...best }
  const url = best.url ?? other.url
  if (url) merged.url = url
  const os = best.os ?? other.os
  if (os) merged.os = os
  const sshTarget = [best, other].find((row) => row.key.startsWith('ssh:'))?.sshTarget ?? best.sshTarget ?? other.sshTarget
  if (sshTarget && !merged.minted) merged.sshTarget = sshTarget
  return merged
}

export function rankAddMachineCandidates(ask: AddMachineAsk, sources: AddMachineSources): AddMachineCandidate[] {
  const askHost = hostOf(ask.url)
  const words = hintWords(ask.hint)
  const all: AddMachineCandidate[] = []
  for (const machine of sources.reachable) {
    if (!machine.url) continue
    const row: AddMachineCandidate = { key: `host:${machine.serverId}`, label: machine.label, detail: machine.url, way: 'code', minted: machine.canMint, url: machine.url, serverId: machine.serverId, isMatch: false }
    if (machine.os) row.os = machine.os
    all.push(foundRow(row))
  }
  for (const target of sources.ssh) {
    all.push({ key: `ssh:${target.target}`, label: sshRowName(target), detail: sshRowDetail(target), way: 'ssh', minted: false, sshTarget: target.target, isMatch: false })
  }
  for (const machine of sources.nearby) {
    const row: AddMachineCandidate = { key: `nearby:${machine.url}`, label: machine.label, detail: machine.url, way: 'code', minted: false, url: machine.url, isMatch: false }
    if (machine.os) row.os = machine.os
    all.push(foundRow(row))
  }

  const addressOf = (candidate: AddMachineCandidate): string | null => {
    if (candidate.url) return hostOf(candidate.url)
    const target = sources.ssh.find((entry) => entry.target === candidate.sshTarget)
    return hostOf(target?.hostName ?? target?.target.replace(/^[^@]*@/, ''))
  }
  const score = (candidate: AddMachineCandidate): number => {
    const address = addressOf(candidate)
    let total = askHost && address === askHost ? 100 : 0
    const text = `${candidate.label} ${candidate.detail}`.toLowerCase()
    for (const word of words) if (text.includes(word)) total += 10
    return total
  }

  const byAddress = new Map<string, AddMachineCandidate>()
  const unaddressed: AddMachineCandidate[] = []
  for (const candidate of all) {
    const address = addressOf(candidate)
    if (!address) { unaddressed.push(candidate); continue }
    const held = byAddress.get(address)
    byAddress.set(address, held ? mergedRow(held, candidate) : candidate)
  }

  if (ask.url && askHost) {
    const held = byAddress.get(askHost)
    if (!held) byAddress.set(askHost, { key: `ask:${ask.url}`, label: askHost, detail: ask.url, way: 'code', minted: false, url: ask.url, isMatch: true })
    else if (!held.url) byAddress.set(askHost, { ...held, url: ask.url, way: 'code', detail: ask.url })
  }
  const rows = [...byAddress.values(), ...unaddressed]

  const scored = rows.map((row) => ({ row, score: row.key.startsWith('ask:') ? 100 : score(row) }))
  scored.sort((a, b) => b.score - a.score || orderOf(a.row) - orderOf(b.row) || a.row.label.localeCompare(b.row.label))
  return scored.map(({ row, score: value }) => ({ ...row, isMatch: value > 0 }))
}
