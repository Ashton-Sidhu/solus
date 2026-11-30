import type { AddMachineAsk, AddMachineWay } from '@solus/contracts/add-machine'
import type { SshTargetCandidate } from '@solus/contracts/remote-machines'
import type { HostOperatingSystem } from '@solus/contracts/types'

/**
 * The machines an Add machine card offers (docs/add-machine-card.md), in the
 * order every way to add a machine uses (docs/host-map.md, "How Solus pairs a
 * machine"): a code this client makes on a host it reaches, then a join with no
 * code where the machine's network trusts the session host, then SSH, then a
 * code. A machine found at a plain `http` address carries the SSH target the card
 * tries when the join is refused. An approval request needs somebody at the
 * machine, so no row gets it: the person chooses it on the card.
 */

/** A host this client reaches. The caller leaves out the session's own host. */
export interface ReachableMachine {
  serverId: string
  label: string
  /** The address this client dials it at; the session host pairs with it there. */
  url?: string
  /** This client may make a pairing code there (`connectionsGeneratePairToken`). */
  canMint: boolean
  /** The operating system the host reported, for the row's mark. */
  os?: HostOperatingSystem
}

/** A Solus server found on the network. */
export interface NearbyMachine {
  label: string
  url: string
  /** The operating system the server announced, for the row's mark. */
  os?: HostOperatingSystem
}

export interface AddMachineSources {
  reachable: readonly ReachableMachine[]
  /** The session host's SSH targets (`hostsListSshConfigHosts`). */
  ssh: readonly SshTargetCandidate[]
  nearby: readonly NearbyMachine[]
}

export interface AddMachineCandidate {
  key: string
  label: string
  /** The address or the SSH target, as the row shows it. */
  detail: string
  way: AddMachineWay
  /** `code` way only: this client makes the code on `serverId`. */
  minted: boolean
  /**
   * The SSH target. On an `ssh` row it is the way. On a `code` row it is the next
   * way when the join with no code is refused: the found address, or the
   * `~/.ssh/config` target for the same address.
   */
  url?: string
  sshTarget?: string
  serverId?: string
  /** The candidate matches the agent's address or the person's words. */
  isMatch: boolean
  /** The operating system a host this client reaches or a nearby server reported. An SSH row has it only when it shares its address with one of them. */
  os?: HostOperatingSystem
}

// Words that name every machine and so match none.
const COMMON_WORDS = new Set(['my', 'the', 'machine', 'computer', 'host', 'server', 'box', 'pc', 'at', 'on', 'to', 'this', 'that', 'link', 'add', 'pair', 'connect', 'with'])

function hostOf(value: string | undefined): string | null {
  if (!value) return null
  try {
    return new URL(/^[a-z]+:\/\//i.test(value) ? value : `http://${value}`).hostname.toLowerCase()
  } catch {
    return null
  }
}

/**
 * The host SSH can try for a Solus address on the network: a plain `http` address,
 * as a server on the LAN or tailnet has. An `https` address is a tunnel or a
 * public name, where SSH does not answer.
 */
function sshHostOf(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' && parsed.hostname ? parsed.hostname : null
  } catch {
    return null
  }
}

/** A row for a machine found at an address: when SSH can try it, SSH is next after the join with no code. */
function foundRow(row: AddMachineCandidate): AddMachineCandidate {
  const host = row.minted || !row.url ? null : sshHostOf(row.url)
  return host ? { ...row, sshTarget: host } : row
}

/** The user of an SSH target (`ada@box:22` is `ada`); empty when it names none. */
export function sshUserOf(target: string): string {
  return /^([^@]*)@/.exec(target.trim())?.[1] ?? ''
}

/** The target with the person's user: `ada@box` with `bo` is `bo@box`; an empty user leaves SSH to choose. */
export function withSshUser(target: string, user: string): string {
  const destination = target.trim().replace(/^[^@]*@/, '')
  return user.trim() ? `${user.trim()}@${destination}` : destination
}

/** The user name a home folder belongs to: the last part of `/Users/ada` or `C:\Users\ada`. */
export function userOfHome(homePath: string | undefined): string {
  return homePath?.split(/[\\/]/).filter(Boolean).at(-1) ?? ''
}

/**
 * Why SSH did not connect at all, from the message of a failed add; null when it
 * connected and failed later, as with a refused key. Then the card offers a code.
 */
export function sshUnreachableReason(message: string): string | null {
  return /connection refused|connection timed out|operation timed out|no route to host|network is unreachable|could not resolve hostname/i.exec(message)?.[0].toLowerCase() ?? null
}

function hintWords(hint: string | undefined): string[] {
  return (hint ?? '').toLowerCase().split(/[^a-z0-9.]+/).filter((word) => word.length >= 3 && !COMMON_WORDS.has(word))
}

/** The alias of an SSH target: `user@alias:port` without its user and port. */
function sshAlias(target: string): string {
  return target.replace(/^[^@]*@/, '').replace(/:\d+$/, '')
}

/** An SSH row's name: the alias alone. The address it resolves to is in the row's detail. */
function sshRowName(target: SshTargetCandidate): string {
  return target.hostName ? sshAlias(target.target) : target.label
}

/** An SSH row's detail: the target as SSH reaches it, with the alias resolved (`ashto@10.10.1.10`). */
function sshRowDetail(target: SshTargetCandidate): string {
  if (!target.hostName) return target.target
  const user = /^[^@]*@/.exec(target.target)?.[0] ?? ''
  const port = /:\d+$/.exec(target.target)?.[0] ?? ''
  return `${user}${target.hostName}${port}`
}

/**
 * How the "Other machine…" row reads what the person typed. A URL, a pair link,
 * or `host:port` without a user is a Solus address; anything else is an SSH
 * target (`user@host`, an alias, a bare host), which can also install Solus.
 */
export function otherMachineWay(typed: string): 'ssh' | 'address' {
  const text = typed.trim()
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return 'address'
  if (!text.includes('@') && /:\d+$/.test(text)) return 'address'
  return 'ssh'
}

/** A code this client makes, an SSH config target, SSH to a found address, a code, an approval. */
function orderOf(candidate: AddMachineCandidate): number {
  if (candidate.minted) return 0
  return candidate.way === 'code' ? 1 : candidate.way === 'ssh' ? 2 : 3
}

/**
 * Two rows for one address: the best way wins. It keeps a Solus address the other
 * shares, so the card can still use a code there, the operating system it reported,
 * and an SSH target, the one `~/.ssh/config` names first: the config sets its user and key.
 */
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

/** The candidates, best first. One row per machine: the same address keeps its best way. */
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

  // One row per address: the best way wins, and the row keeps the friendliest name.
  const byAddress = new Map<string, AddMachineCandidate>()
  const unaddressed: AddMachineCandidate[] = []
  for (const candidate of all) {
    const address = addressOf(candidate)
    if (!address) { unaddressed.push(candidate); continue }
    const held = byAddress.get(address)
    byAddress.set(address, held ? mergedRow(held, candidate) : candidate)
  }

  // The agent's address is always offered, also when no source knows it.
  if (ask.url && askHost) {
    const held = byAddress.get(askHost)
    if (!held) byAddress.set(askHost, { key: `ask:${ask.url}`, label: askHost, detail: ask.url, way: 'code', minted: false, url: ask.url, isMatch: true })
    // An SSH row at the agent's address joins there first, with SSH next; it keeps its config name.
    else if (!held.url) byAddress.set(askHost, { ...held, url: ask.url, way: 'code', detail: ask.url })
  }
  const rows = [...byAddress.values(), ...unaddressed]

  const scored = rows.map((row) => ({ row, score: row.key.startsWith('ask:') ? 100 : score(row) }))
  scored.sort((a, b) => b.score - a.score || orderOf(a.row) - orderOf(b.row) || a.row.label.localeCompare(b.row.label))
  return scored.map(({ row, score: value }) => ({ ...row, isMatch: value > 0 }))
}
