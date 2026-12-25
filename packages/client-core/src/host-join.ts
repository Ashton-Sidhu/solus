
import type { HostListing } from '@solus/contracts/host-list'
import type { HostOperatingSystem } from '@solus/contracts/types'
import type { DirectoryHost } from '@solus/contracts/uplink'
import type { FoundHostAnswer } from '@solus/contracts/settings'
import { dialableRoutes, listedRoutes, mergeRoutes, type HostRoute, type RouteSource } from '@solus/contracts/host-routes'
import { deviceRoutes, isDeviceRoute, type HostCredential } from './host-credentials'
import { LOCAL_SERVER_ID, pairedAddress, type KnownHost, type KnownHostUplink } from './known-host'
import type { KnownWorkspace } from './workspace-registry'
import type { AnswerState } from './host-catalog'
import { urlHost } from './pairing'

export interface DirectoryAnswer {
  directoryUrl: string
  hosts: readonly DirectoryHost[]
  workspaces: readonly KnownWorkspace[]
  sessionCloudSync?: boolean
}

export interface LearnedFacts {
  routes?: Partial<Record<RouteSource, HostRoute[]>>
  identityKey?: string
  os?: HostOperatingSystem
  lastConnected?: number
}

export interface CatalogAnswers {
  listings: ReadonlyMap<string, HostListing>
  listState: AnswerState
  directory: DirectoryAnswer | null
  credentials: ReadonlyMap<string, HostCredential>
  learned: ReadonlyMap<string, LearnedFacts>
  deviceHostId?: string | null
  foundHostAnswers?: Readonly<Record<string, FoundHostAnswer>>
}

export interface FoundHost {
  hostId: string
  label: string
  os?: HostOperatingSystem
  answer: 'unasked' | FoundHostAnswer
  isReachable: boolean
}

function isFoundHost(listed: DirectoryHost, answers: CatalogAnswers): boolean {
  return listed.kind === 'personal'
    && listed.hostId !== answers.deviceHostId
    && !answers.credentials.get(listed.hostId)?.token
    && answers.foundHostAnswers?.[listed.hostId] !== 'connect'
}

export function foundHostsOf(answers: CatalogAnswers, joinedIds: ReadonlySet<string>, clientOrigin: string): FoundHost[] {
  return (answers.directory?.hosts ?? [])
    .filter((listed) => listed.kind === 'personal' && listed.hostId !== answers.deviceHostId && !joinedIds.has(listed.hostId))
    .map((listed) => {
      const found: FoundHost = {
        hostId: listed.hostId,
        label: listed.label,
        answer: answers.foundHostAnswers?.[listed.hostId] ?? 'unasked',
        isReachable: dialableRoutes(listed.routes, clientOrigin).length > 0,
      }
      if (listed.os) found.os = listed.os
      return found
    })
}

function uplinkOf(host: DirectoryHost, directoryUrl: string): KnownHostUplink {
  const uplink: KnownHostUplink = { hostId: host.hostId, directoryUrl, kind: host.kind }
  if (host.organizationIds.length > 0) uplink.organizationIds = [...host.organizationIds]
  if (host.ownerName) uplink.ownerName = host.ownerName
  if (host.ownerUserId) uplink.ownerUserId = host.ownerUserId
  if (host.hasManagedCompute) uplink.hasManagedCompute = true
  if (host.managedState) uplink.managedState = host.managedState
  if (host.serviceMachine) uplink.serviceMachine = { ...host.serviceMachine }
  return uplink
}

function isListingReachable(host: DirectoryHost, routes: readonly HostRoute[], clientOrigin: string): boolean {
  return host.hasManagedCompute === true || !clientOrigin.startsWith('https:') || dialableRoutes(routes, clientOrigin).length > 0
}

function withLearnedRoutes(routes: readonly HostRoute[], learned: LearnedFacts | undefined): HostRoute[] {
  const sources = learned?.routes
  if (!sources) return [...routes]
  const replaced = new Set(Object.keys(sources))
  const added = (Object.keys(sources) as RouteSource[]).flatMap((source) => sources[source] ?? [])
  return [...routes.filter((route) => !replaced.has(route.source ?? 'pairing')), ...added]
}

interface HostAnswers {
  base: KnownHost
  listed: DirectoryHost | undefined
  credential: HostCredential | undefined
  learned: LearnedFacts | undefined
}

function joinedRoutes({ base, listed, credential, learned }: HostAnswers, now: number, clientOrigin: string): HostRoute[] | null {
  const own = credential ? [...credential.routes, ...base.routes.filter((route) => !isDeviceRoute(route))] : base.routes
  const routes = withLearnedRoutes(own, learned)
  if (!listed) return routes
  const merged = mergeRoutes(routes, listed.routes, 'directory', now)
  return credential?.token || isListingReachable(listed, merged, clientOrigin) ? merged : null
}

function credentialFacts(credential: HostCredential | undefined): Pick<KnownHost, 'sessionToken' | 'routeOrder' | 'tokenPairedOverHttps' | 'identityKey' | 'ownerPairedAt'> {
  if (!credential) return { sessionToken: '' }
  const facts: Pick<KnownHost, 'sessionToken' | 'routeOrder' | 'tokenPairedOverHttps' | 'identityKey' | 'ownerPairedAt'> = { sessionToken: credential.token }
  if (credential.routeOrder) facts.routeOrder = credential.routeOrder
  if (credential.tokenPairedOverHttps) facts.tokenPairedOverHttps = true
  if (credential.identityKey) facts.identityKey = credential.identityKey
  if (credential.ownerPairedAt !== undefined) facts.ownerPairedAt = credential.ownerPairedAt
  return facts
}

function joinedHost(answers: HostAnswers, routes: HostRoute[], directoryUrl: string): KnownHost {
  const { base, listed, learned } = answers
  const { identityKey: pairedKey, ...credential } = credentialFacts(answers.credential)
  const host: KnownHost = {
    id: base.id,
    label: listed?.kind === 'cloud' ? listed.label : base.label,
    hostId: base.hostId,
    lastConnected: Math.max(base.lastConnected, learned?.lastConnected ?? 0),
    routes,
    ...credential,
  }
  if (base.hasUserLabel) host.hasUserLabel = true
  const os = learned?.os ?? base.os ?? listed?.os
  if (os) host.os = os
  const identityKey = pairedKey ?? learned?.identityKey ?? base.identityKey
  if (identityKey) host.identityKey = identityKey
  if (listed) host.uplink = uplinkOf(listed, directoryUrl)
  return host
}

export function joinHosts(answers: CatalogAnswers, now: number, clientOrigin: string): KnownHost[] {
  const directoryUrl = answers.directory?.directoryUrl ?? ''
  const byHostId = new Map((answers.directory?.hosts ?? []).map((host) => [host.hostId, host]))
  const joined: KnownHost[] = []
  const seen = new Set<string>()
  const add = (base: KnownHost, listed: DirectoryHost | undefined): void => {
    seen.add(base.id)
    const hostAnswers: HostAnswers = { base, listed, credential: answers.credentials.get(base.id), learned: answers.learned.get(base.id) }
    const routes = joinedRoutes(hostAnswers, now, clientOrigin)
    if (routes) joined.push(joinedHost(hostAnswers, routes, directoryUrl))
  }
  for (const listing of answers.listings.values()) {
    const listed = byHostId.get(listing.hostId)
    byHostId.delete(listing.hostId)
    add(hostOfListing(listing), listed)
  }
  for (const listed of byHostId.values()) {
    if (seen.has(listed.hostId) || isFoundHost(listed, answers)) continue
    add({ id: listed.hostId, label: listed.label, sessionToken: '', hostId: listed.hostId, lastConnected: 0, routes: [], os: listed.os }, listed)
  }
  for (const [id, credential] of answers.credentials) {
    if (seen.has(id) || id === LOCAL_SERVER_ID) continue
    if (answers.listState !== 'failed' && id !== answers.deviceHostId) continue
    const address = pairedAddress(credential)
    add({ id, label: address ? urlHost(address) : id, sessionToken: '', hostId: id, lastConnected: 0, routes: [] }, undefined)
  }
  return joined
}

function hostOfListing(listing: HostListing): KnownHost {
  const host: KnownHost = { id: listing.id, label: listing.label, sessionToken: '', hostId: listing.hostId, lastConnected: listing.lastConnected, routes: listing.routes }
  if (listing.hasUserLabel) host.hasUserLabel = true
  if (listing.os) host.os = listing.os
  if (listing.identityKey) host.identityKey = listing.identityKey
  return host
}

export function listingOf(host: KnownHost): HostListing | null {
  if (host.id === LOCAL_SERVER_ID || host.uplink?.kind === 'cloud' || !host.sessionToken) return null
  const listing: HostListing = { id: host.id, label: host.label, hostId: host.hostId, routes: listedRoutes(host.routes), lastConnected: host.lastConnected }
  if (host.hasUserLabel) listing.hasUserLabel = true
  if (host.os) listing.os = host.os
  if (host.identityKey) listing.identityKey = host.identityKey
  return listing
}

export function credentialOf(host: KnownHost): HostCredential {
  const credential: HostCredential = { token: host.sessionToken, routes: deviceRoutes(host.routes) }
  if (host.identityKey) credential.identityKey = host.identityKey
  if (host.tokenPairedOverHttps) credential.tokenPairedOverHttps = true
  if (host.routeOrder) credential.routeOrder = host.routeOrder
  if (host.ownerPairedAt !== undefined) credential.ownerPairedAt = host.ownerPairedAt
  return credential
}
