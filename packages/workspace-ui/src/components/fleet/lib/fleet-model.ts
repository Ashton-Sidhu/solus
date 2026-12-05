import type { AnswerState } from '@solus/client-core/host-catalog'
import type { ServerUpdateProgress } from '@solus/client-core/server-update-steps'
import type { HostReadiness, HostReadinessAction, HostReadinessCopy } from '@solus/client-core/host-readiness'
import type { RouteKind } from '@solus/contracts/host-routes'
import type { HostOperatingSystem } from '@solus/contracts/types'
import type { ManagedHostLifecycle } from '@solus/contracts/uplink'
import type { FoundMachine } from './discover'


export type FleetZoneId = 'own' | 'cloud' | 'shared'

export type FleetState = 'running' | 'idle' | 'checking' | 'starting' | 'reconnecting' | 'unreachable' | 'stopped'

export type FleetTone = 'ok' | 'warn' | 'bad' | 'off'

export interface FleetMachine {
  serverId: string
  installationId: string | null
  label: string
  os?: HostOperatingSystem
  isCloud: boolean
  hasManagedCompute: boolean
  isThisDevice: boolean
  zone: FleetZoneId | 'device'
  group: string | null
  state: FleetState
  sessions: number
  cpu: number | null
  memory: number | null
  latencyMs: number | null
  traffic: Traffic | null
  routeKind: RouteKind | null
  routeInUse: RouteInUse | null
  address: string | null
  hasUpdate: boolean
  update: ServerUpdateProgress | null
  problem: HostReadinessCopy | null
}

export interface Traffic {
  down: number
  up: number
}

export interface RouteInUse {
  kind: RouteKind
  phase: 'in-use' | 'connecting' | 'refused'
}

export interface FleetMachineInput {
  serverId: string
  installationId?: string
  label: string
  os?: HostOperatingSystem
  isThisDevice: boolean
  isCloud: boolean
  hasManagedCompute: boolean
  principal?: 'local-owner' | 'remote-owner' | 'org-member' | 'guest' | 'runner' | 'system'
  ownerName?: string
  organizationName?: string
  readiness: HostReadiness
  managedState?: ManagedHostLifecycle
  routeKind: RouteKind | null
  dialedRouteKind?: RouteKind
  address?: string
  sessions: number
  load: { cpu: number | null; memory: number | null; latencyMs: number | null; traffic?: Traffic | null } | null
  hasUpdate: boolean
  update?: ServerUpdateProgress | null
  readinessCopy?: HostReadinessCopy
}

export function fleetMachine(input: FleetMachineInput): FleetMachine {
  const state = fleetStateOf(input.readiness, input.managedState, input.sessions)
  const zone = zoneOf(input)
  const isAnswering = state === 'running' || state === 'idle'
  return {
    serverId: input.serverId,
    installationId: input.installationId ?? null,
    label: input.label,
    os: input.os,
    isCloud: input.isCloud,
    hasManagedCompute: input.hasManagedCompute,
    isThisDevice: input.isThisDevice,
    zone,
    group: groupOf(zone, input),
    state,
    sessions: isAnswering ? input.sessions : 0,
    ...loadOf(input, isAnswering),
    routeKind: input.routeKind,
    routeInUse: input.isThisDevice || !input.dialedRouteKind ? null : routeInUseOf(input.dialedRouteKind, input.readiness),
    address: input.address ?? null,
    hasUpdate: input.hasUpdate && !input.update,
    update: input.update ?? null,
    problem: problemOf(input, state),
  }
}

function loadOf(input: FleetMachineInput, isAnswering: boolean): Pick<FleetMachine, 'cpu' | 'memory' | 'latencyMs' | 'traffic'> {
  if (!isAnswering) return { cpu: null, memory: null, latencyMs: null, traffic: null }
  const isRemote = !input.isThisDevice
  return {
    cpu: input.load?.cpu ?? null,
    memory: input.load?.memory ?? null,
    latencyMs: isRemote ? input.load?.latencyMs ?? null : null,
    traffic: isRemote ? input.load?.traffic ?? null : null,
  }
}

function problemOf(input: FleetMachineInput, state: FleetState): HostReadinessCopy | null {
  const isDown = state === 'unreachable' || state === 'reconnecting' || state === 'checking'
  return input.readiness !== 'ready' && isDown ? input.readinessCopy ?? null : null
}

function routeInUseOf(kind: RouteKind, readiness: HostReadiness): RouteInUse | null {
  if (readiness === 'ready') return { kind, phase: 'in-use' }
  if (readiness === 'checking' || readiness === 'reconnecting') return { kind, phase: 'connecting' }
  if (readiness === 'refused') return { kind, phase: 'refused' }
  return null
}

function zoneOf(input: FleetMachineInput): FleetMachine['zone'] {
  if (input.isThisDevice) return 'device'
  if (input.isCloud) return 'cloud'
  if (input.principal === 'org-member' || input.principal === 'guest') return 'shared'
  return 'own'
}

function groupOf(zone: FleetMachine['zone'], input: FleetMachineInput): string | null {
  if (zone === 'cloud') return input.organizationName ?? null
  if (zone === 'shared') return input.ownerName ?? input.organizationName ?? null
  return null
}

export function fleetStateOf(readiness: HostReadiness, managedState: ManagedHostLifecycle | undefined, sessions: number): FleetState {
  if (managedState === 'stopped' || managedState === 'stopping' || managedState === 'deleting') return 'stopped'
  if (managedState === 'provisioning' || managedState === 'starting') return 'starting'
  if (managedState === 'failed') return 'unreachable'
  if (readiness === 'ready') return sessions > 0 ? 'running' : 'idle'
  if (readiness === 'checking') return 'checking'
  if (readiness === 'reconnecting') return 'reconnecting'
  return 'unreachable'
}

export function toneOf(state: FleetState): FleetTone {
  if (state === 'running' || state === 'idle') return 'ok'
  if (state === 'unreachable') return 'bad'
  if (state === 'stopped') return 'off'
  return 'warn'
}

export function needsAttention(machine: FleetMachine): boolean {
  return machine.state === 'unreachable' || machine.state === 'reconnecting' || machine.hasUpdate
}


export interface Point { x: number; y: number }

export interface FleetZone {
  id: FleetZoneId
  label: string
  isViaTunnel: boolean
  cardCapacity: number
}

export const ZONES: readonly FleetZone[] = [
  { id: 'own', label: 'Your machines', isViaTunnel: false, cardCapacity: 5 },
  { id: 'cloud', label: 'Solus Cloud', isViaTunnel: true, cardCapacity: 3 },
  { id: 'shared', label: 'Shared with you', isViaTunnel: true, cardCapacity: 1 },
]

export type ZoneAnswers = Record<FleetZoneId, AnswerState>

export const ZONES_ANSWERED = { own: 'ready', cloud: 'ready', shared: 'ready' } satisfies ZoneAnswers

export interface MachinesByZone {
  own: FleetMachine[]
  cloud: FleetMachine[]
  shared: FleetMachine[]
}

export function machinesByZone(machines: readonly FleetMachine[]): MachinesByZone {
  const byZone: MachinesByZone = { own: [], cloud: [], shared: [] }
  for (const machine of machines) if (machine.zone !== 'device') byZone[machine.zone].push(machine)
  return byZone
}

export function isZoneFull(zone: FleetZone, count: number): boolean {
  return count > zone.cardCapacity
}

export function groupsOf(machines: readonly FleetMachine[]): Array<{ group: string | null; machines: FleetMachine[] }> {
  const groups = new Map<string | null, FleetMachine[]>()
  for (const machine of machines) {
    const list = groups.get(machine.group)
    if (list) list.push(machine)
    else groups.set(machine.group, [machine])
  }
  return [...groups].map(([group, list]) => ({ group, machines: list }))
}


export interface FleetRollup {
  total: number
  answering: number
  reconnecting: number
  unreachable: number
  stopped: number
  sessions: number
  medianLatencyMs: number | null
  averageCpu: number | null
}

export function rollup(machines: readonly FleetMachine[]): FleetRollup {
  const answering = machines.filter((machine) => machine.state === 'running' || machine.state === 'idle')
  const latencies = answering.flatMap((machine) => machine.latencyMs === null ? [] : [machine.latencyMs]).sort((a, b) => a - b)
  const cpus = answering.flatMap((machine) => machine.cpu === null ? [] : [machine.cpu])
  return {
    total: machines.length,
    answering: answering.length,
    reconnecting: machines.filter((machine) => machine.state === 'reconnecting' || machine.state === 'checking' || machine.state === 'starting').length,
    unreachable: machines.filter((machine) => machine.state === 'unreachable').length,
    stopped: machines.filter((machine) => machine.state === 'stopped').length,
    sessions: machines.reduce((sum, machine) => sum + machine.sessions, 0),
    medianLatencyMs: latencies.length ? latencies[Math.floor(latencies.length / 2)]! : null,
    averageCpu: cpus.length ? Math.round(cpus.reduce((sum, cpu) => sum + cpu, 0) / cpus.length) : null,
  }
}


export const MAP_HEIGHT = 26
export const ZONE_HEADER = 2.125
export const CARD_HEIGHT = 3.25
const CARD_GAP = 0.375
const ZONE_FOOT = 0.5
const ZONE_GAP = 0.625
const MAP_MARGIN = 1
const ZONE_INSET = 0.5
const ZONE_WIDTH = { share: 26.5, most: 15 }
const HUB_WIDTH = { share: 24, most: 13.5 }
const LINK_ROOM = { beforeDevice: 0.4, toTunnel: 0.18 }
const UNMEASURED_MAP_WIDTH = 48

export interface ZoneBox { x: number; y: number; w: number; h: number }

export type ZoneSlot =
  | { kind: 'host'; machine: FleetMachine }
  | { kind: 'found'; machine: FoundMachine }
  | { kind: 'add'; way: Extract<AddWay, 'cloud' | 'pair'> }
  | { kind: 'empty' }
  | { kind: 'unread'; state: Exclude<AnswerState, 'ready'> }
  | { kind: 'more'; count: number }

export const OPEN_ZONE_CARDS = 40

export interface ZoneRow {
  slot: ZoneSlot
  at: Point
  port: Point
}

export interface ZoneLayout {
  zone: FleetZone
  hosts: FleetMachine[]
  isFull: boolean
  isOpen: boolean
  rows: ZoneRow[]
  moreFound: number
  box: ZoneBox
  linkStart: Point
  port: Point
}

export interface MapLayout {
  height: number
  zones: ZoneLayout[]
  lanes: { first: number; step: number }
  hub: Point & { w: number }
  tunnel: Point
  cardWidth: number
  zoneInset: number
}

function zoneSlots(zone: FleetZone, hosts: readonly FleetMachine[], found: readonly FoundMachine[], answer: AnswerState): ZoneSlot[] {
  const slots: ZoneSlot[] = hosts.slice(0, OPEN_ZONE_CARDS).map((machine) => ({ kind: 'host', machine }))
  if (hosts.length > OPEN_ZONE_CARDS) return [...slots, { kind: 'more', count: hosts.length - OPEN_ZONE_CARDS }]
  if (answer !== 'ready') return [...slots, { kind: 'unread', state: answer }]
  for (const machine of found.filter((machine) => machine.zone === zone.id).slice(0, Math.max(0, zone.cardCapacity - slots.length))) {
    slots.push({ kind: 'found', machine })
  }
  if (zone.id === 'cloud' && slots.length < zone.cardCapacity) slots.push({ kind: 'add', way: 'cloud' })
  if (slots.length === 0) {
    slots.push(zone.id === 'own' ? { kind: 'add', way: 'pair' } : { kind: 'empty' })
  }
  return slots
}

export const REACH_LANE_PITCH = 0.625

export interface MapLayoutOptions {
  open?: ReadonlySet<FleetZoneId>
  reachLanes?: number
}

export function mapLayout(byZone: MachinesByZone, found: readonly FoundMachine[], mapWidth: number, answers: ZoneAnswers = ZONES_ANSWERED, options: MapLayoutOptions = {}): MapLayout {
  const across = (rem: number) => (rem / (mapWidth > 0 ? mapWidth : UNMEASURED_MAP_WIDTH)) * 100
  const zoneWidth = Math.min(ZONE_WIDTH.share, across(ZONE_WIDTH.most))
  const hubWidth = Math.min(HUB_WIDTH.share, across(HUB_WIDTH.most))
  const margin = across(MAP_MARGIN)
  const laneRoom = across((options.reachLanes ?? 0) * REACH_LANE_PITCH)
  const zoneInset = across(ZONE_INSET)
  const linkRoom = 100 - 2 * margin - laneRoom - 2 * zoneWidth - hubWidth
  const ownLeft = margin + laneRoom
  const hubLeft = ownLeft + zoneWidth + linkRoom * LINK_ROOM.beforeDevice
  const tunnel = { x: hubLeft + hubWidth + linkRoom * LINK_ROOM.toTunnel, y: 50 }

  const stacked = ZONES.map((zone) => {
    const hosts = byZone[zone.id]
    const isOpen = isZoneFull(zone, hosts.length) && !!options.open?.has(zone.id)
    const isFull = isZoneFull(zone, hosts.length) && !isOpen
    const slots = isFull ? [] : zoneSlots(zone, hosts, found, answers[zone.id])
    const rowCount = isFull ? zone.cardCapacity : slots.length
    const moreFound = found.filter((machine) => machine.zone === zone.id).length - slots.filter((slot) => slot.kind === 'found').length
    return { zone, hosts, isFull, isOpen, slots, moreFound, height: ZONE_HEADER + rowCount * CARD_HEIGHT + (rowCount - 1) * CARD_GAP + ZONE_FOOT }
  })
  const heightOf = (zones: typeof stacked) => zones.reduce((sum, other) => sum + other.height, 0)
  const sideHeight = (isViaTunnel: boolean) => {
    const stack = stacked.filter((other) => other.zone.isViaTunnel === isViaTunnel)
    return heightOf(stack) + (stack.length - 1) * ZONE_GAP
  }
  const height = Math.max(MAP_HEIGHT, sideHeight(false) + 2 * MAP_MARGIN, sideHeight(true) + 2 * MAP_MARGIN)
  const down = (rem: number) => (rem / height) * 100
  const hub = { x: hubLeft + hubWidth / 2, y: 50, w: hubWidth }

  const zones = stacked.map(({ zone, hosts, isFull, isOpen, slots, moreFound, height: zoneHeight }) => {
    const stack = stacked.filter((other) => other.zone.isViaTunnel === zone.isViaTunnel)
    const above = stack.slice(0, stack.findIndex((other) => other.zone.id === zone.id))
    const top = (height - sideHeight(zone.isViaTunnel)) / 2 + heightOf(above) + above.length * ZONE_GAP
    const x = zone.isViaTunnel ? 100 - margin - zoneWidth : ownLeft
    const facingEdge = zone.isViaTunnel ? x : x + zoneWidth
    const rows = slots.map((slot, index) => {
      const y = down(top + ZONE_HEADER + index * (CARD_HEIGHT + CARD_GAP) + CARD_HEIGHT / 2)
      return { slot, at: { x: x + zoneWidth / 2, y }, port: { x: zone.isViaTunnel ? facingEdge + zoneInset : facingEdge - zoneInset, y } }
    })
    return {
      zone,
      hosts,
      isFull,
      isOpen,
      rows,
      moreFound,
      box: { x, y: down(top), w: zoneWidth, h: down(zoneHeight) },
      linkStart: zone.isViaTunnel ? tunnel : { x: hubLeft, y: hub.y },
      port: { x: facingEdge, y: down(top + zoneHeight / 2) },
    }
  })
  return {
    height,
    zones,
    hub,
    tunnel,
    cardWidth: zoneWidth - 2 * zoneInset,
    zoneInset,
    lanes: { first: ownLeft - across(REACH_LANE_PITCH) / 2, step: -across(REACH_LANE_PITCH) },
  }
}


export function linkPath(from: Point, to: Point): string {
  const middle = (from.x + to.x) / 2
  return `M ${from.x} ${from.y} C ${middle} ${from.y}, ${middle} ${to.y}, ${to.x} ${to.y}`
}

export function travelSeconds(sessions: number): number {
  return Math.max(3.5, 8 - Math.log2(sessions + 1) * 0.7)
}


export type TileColorMode = 'status' | 'cpu' | 'sessions'

export function tileFill(machine: FleetMachine, mode: TileColorMode): string | null {
  const tone = toneOf(machine.state)
  if (tone === 'off') return null
  if (tone === 'warn') return 'var(--warning)'
  if (tone === 'bad') return 'var(--solus-status-error)'
  if (mode === 'status') return machine.sessions ? mix('var(--solus-status-running)', 35 + Math.min(machine.sessions, 5) * 12) : mix('var(--success)', 80)
  if (mode === 'cpu') {
    const cpu = machine.cpu ?? 0
    if (cpu < 60) return mix('var(--success)', 45 + cpu * 0.9)
    if (cpu < 80) return mix('var(--warning)', 55 + (cpu - 60) * 2)
    return 'var(--solus-status-error)'
  }
  return machine.sessions ? mix('var(--solus-status-running)', 22 + Math.min(machine.sessions, 5) * 15) : 'var(--wash-3)'
}

function mix(color: string, percent: number): string {
  return `color-mix(in oklch, ${color} ${Math.round(percent)}%, transparent)`
}


export type AddWay = 'nearby' | 'cloud' | 'pair' | 'ssh'

export function machineMatches(machine: FleetMachine, query: string): boolean {
  const typed = query.trim().toLowerCase()
  if (!typed) return true
  return [machine.label, machine.group ?? '', machine.os ?? ''].some((text) => text.toLowerCase().includes(typed))
}

const ROUTE_NAMES = {
  lan: 'Local network',
  tailnet: 'Tailscale',
  vpn: 'VPN',
  public: 'Internet',
  tunnel: 'Solus tunnel',
  forwarded: 'SSH forward',
} satisfies Record<RouteKind, string>

export function routeInUseLabel(route: RouteInUse): string {
  const phase = route.phase === 'in-use' ? 'in use' : route.phase === 'connecting' ? 'connecting' : 'sign-in refused'
  return `${ROUTE_NAMES[route.kind]}: ${phase}`
}

export function routeHops(machine: FleetMachine): string[] {
  if (machine.isThisDevice) return ['This device']
  const route = machine.routeInUse ? ROUTE_NAMES[machine.routeInUse.kind] : 'Not connected'
  return ['This device', route, ...(machine.group ? [machine.group] : []), machine.label]
}

export type AttentionKind = 'unreachable' | 'reconnecting' | 'update'

export function attentionKindOf(machine: FleetMachine): AttentionKind | null {
  return machine.state === 'unreachable' ? 'unreachable'
    : machine.state === 'reconnecting' ? 'reconnecting'
      : machine.hasUpdate ? 'update'
        : null
}

export interface AttentionRow {
  kind: AttentionKind
  title: string
  note: string
  serverIds: string[]
  fix: HostReadinessAction | null
}

const ATTENTION_NOTE = {
  unreachable: 'Solus cannot reach it',
  reconnecting: 'Reconnecting',
  update: 'An update is ready',
} satisfies Record<AttentionKind, string>

export function attentionRows(machines: readonly FleetMachine[], maxSingleRows = 5): AttentionRow[] {
  const listed = machines.flatMap((machine) => {
    const kind = attentionKindOf(machine)
    return kind ? [{ machine, kind }] : []
  })
  if (listed.length <= maxSingleRows) {
    return listed.map(({ machine, kind }) => ({
      kind,
      title: machine.label,
      note: kind === 'unreachable' && machine.problem ? machine.problem.label : ATTENTION_NOTE[kind],
      serverIds: [machine.serverId],
      fix: kind === 'unreachable' ? machine.problem?.action ?? 'retry' : null,
    }))
  }
  const order: AttentionKind[] = ['unreachable', 'reconnecting', 'update']
  return order.flatMap((kind) => {
    const hosts = listed.filter((entry) => entry.kind === kind).map((entry) => entry.machine)
    if (!hosts.length) return []
    const names = hosts.slice(0, 3).map((machine) => machine.label).join(', ')
    return [{
      kind,
      title: `${hosts.length} ${hosts.length === 1 ? 'host' : 'hosts'}`,
      note: hosts.length > 3 ? `${names}, and ${hosts.length - 3} more` : names,
      serverIds: hosts.map((machine) => machine.serverId),
      fix: kind === 'unreachable' ? 'retry' : null,
    }]
  })
}

export function hostKindLabel(machine: FleetMachine): string {
  if (machine.zone === 'device') return 'This device'
  if (machine.zone === 'cloud') return machine.group ? `Solus Cloud · ${machine.group}` : 'Solus Cloud'
  if (machine.zone === 'shared') return machine.group ? `Shared by ${machine.group}` : 'Shared with you'
  if (machine.routeKind === 'forwarded') return 'SSH or WSL'
  return machine.routeKind ? ROUTE_NAMES[machine.routeKind] : 'Your machine'
}


export function trafficOf(machines: readonly FleetMachine[]): number {
  return machines.reduce((sum, machine) => sum + (machine.traffic ? machine.traffic.down + machine.traffic.up : 0), 0)
}

export function trafficWidth(kilobytesPerSecond: number): number {
  return 1.25 + Math.min(4.25, Math.log2(1 + kilobytesPerSecond / 4) * 0.85)
}

export function trafficText(traffic: Traffic | null): string | null {
  if (!traffic) return null
  if (traffic.down + traffic.up < 0.1) return 'no traffic'
  return `↓ ${traffic.down} KB/s ↑ ${traffic.up} KB/s`
}


export type LoadMeasure = 'cpu' | 'memory'
export type LoadLevel = 'low' | 'medium' | 'high'

export function loadLevel(value: number): LoadLevel {
  return value >= 80 ? 'high' : value >= 60 ? 'medium' : 'low'
}

function busiestReading(machine: FleetMachine): number {
  return Math.max(machine.cpu ?? 0, machine.memory ?? 0)
}

export function busiestHosts(machines: readonly FleetMachine[]): FleetMachine[] {
  return machines
    .filter((machine) => toneOf(machine.state) === 'ok' && (machine.cpu !== null || machine.memory !== null))
    .sort((a, b) => busiestReading(b) - busiestReading(a))
}

export function typicalLoad(machines: readonly FleetMachine[], measure: LoadMeasure): number | null {
  const readings = machines.flatMap((machine) => (machine[measure] === null ? [] : [machine[measure]])).sort((a, b) => a - b)
  return readings.length ? readings[Math.floor(readings.length / 2)]! : null
}

export interface LoadPoint {
  machine: FleetMachine
  cpu: number
  memory: number
  radius: number
  label: string
}

export function loadPoints(machines: readonly FleetMachine[]): LoadPoint[] {
  const ranked = busiestHosts(machines).filter((machine) => machine.cpu !== null && machine.memory !== null)
  return ranked.map((machine) => ({
    machine,
    cpu: machine.cpu!,
    memory: machine.memory!,
    radius: machine.sessions ? 4 + Math.min(machine.sessions, 4) : 3.5,
    label: `${machine.label} · CPU ${machine.cpu}% · memory ${machine.memory}% · ${machine.sessions ? `${machine.sessions} ${machine.sessions === 1 ? 'session' : 'sessions'}` : 'idle'}`,
  }))
}

export function highCount(points: readonly LoadPoint[]): number {
  return points.filter((point) => loadLevel(Math.max(point.cpu, point.memory)) === 'high').length
}

export interface StatusItem {
  key: string
  state: 'reconnecting' | 'stopped' | 'unreachable' | 'signin' | 'update'
  label: string
  count: number
}

export interface StatusLine {
  online: number
  total: number
  items: StatusItem[]
}

export function statusLine(machines: readonly FleetMachine[]): StatusLine {
  const items = new Map<string, StatusItem>()
  const add = (key: string, state: StatusItem['state'], label: string) => {
    const item = items.get(key) ?? { key, state, label, count: 0 }
    item.count++
    items.set(key, item)
  }
  let online = 0
  for (const machine of machines) {
    const tone = toneOf(machine.state)
    if (tone === 'ok') online++
    else if (tone === 'off') add('stopped', 'stopped', 'Stopped')
    else if (tone === 'warn') add('reconnecting', 'reconnecting', 'Reconnecting')
    else if (machine.problem?.action === 'pair-again') add(`bad:${machine.problem.label}`, 'signin', machine.problem.label)
    else add(`bad:${machine.problem?.label ?? 'Unreachable'}`, 'unreachable', machine.problem?.label ?? 'Unreachable')
    if (machine.hasUpdate) add('update', 'update', 'Update available')
  }
  const order = { unreachable: 0, signin: 1, reconnecting: 2, stopped: 3, update: 4 } satisfies Record<StatusItem['state'], number>
  return { online, total: machines.length, items: [...items.values()].sort((a, b) => order[a.state] - order[b.state] || b.count - a.count) }
}
