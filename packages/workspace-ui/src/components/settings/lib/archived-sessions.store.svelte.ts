import { SvelteMap } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import { sessionHomeId } from '@solus/client-core/session-home'
import { knownRunnerFor } from '@solus/client-core/session-runner'
import { sessionListOutbox } from '@solus/client-core/session-list-outbox'
import type { SessionRecord } from '@solus/contracts/types'
import { accountStore } from '../../../contexts/account/account.store.svelte'
import { serversStore } from '../../../contexts/connections/servers.store.svelte'
import { projectOnClient } from '../../../contexts/projects/project-rules'
import { recordVisibleInWindow } from '../../../lib/organization-filter'
import { projectDirLabel } from '../../../lib/paths'
import { settingsHost } from './settings-host.svelte'

type ArchiveHost = { serverId: string; label: string }
type ArchiveEntry = { serverId: string; hostLabel: string; record: SessionRecord; archivedAt: number }

function archiveScope(hosts: ArchiveHost[]) {
  void accountStore.person
  const organizationId = serversStore.activeOrganizationId
  const cloud = serversStore.activeCloudServerId
  const allHosts = settingsHost.isAllServers
  const labels = new Map(hosts.map(host => [host.serverId, host.label]))
  const sources = hosts.map(host => host.serverId)
  const isCloudHost = (id: string) => serversStore.cloudHostIds.has(id)
  if (cloud && organizationId && serversStore.savesSessionsToCloud(organizationId)
    && (allHosts || sources.some(isCloudHost))) sources.push(cloud)
  const ready = sources.filter(id => serversStore.readinessFor(id).readiness === 'ready')
  const connections = { serverIds: () => ready, isCloudHost }

  function hostLabel(serverId: string, record: SessionRecord): string | null {
    if (!recordVisibleInWindow(record.organizationId, organizationId, serverId)) return null
    if (serverId !== cloud) {
      if (sessionHomeId(serverId, record, connections) !== serverId) return null
      return labels.get(serverId) ?? null
    }
    const machine = record.runnerHostId && knownRunnerFor(record.runnerHostId)
    if (machine && ready.includes(machine) && !isCloudHost(machine)) return null
    const label = machine && labels.get(machine)
    if (label) return label
    return allHosts ? 'Solus Cloud' : null
  }

  return { ready, hostLabel, unavailable: sources.length !== ready.length }
}

export class SessionArchive {
  private readonly entries = new SvelteMap<string, ArchiveEntry>()
  loading = $state(false)
  failed = $state(false)
  hasSource = $state(false)

  watch(hosts: ArchiveHost[]): () => void {
    const scope = archiveScope(hosts)
    this.entries.clear()
    this.failed = scope.unavailable
    this.hasSource = scope.ready.length > 0
    this.loading = scope.ready.length > 0
    let active = true
    let pending = scope.ready.length
    const stops = scope.ready.map(serverId => {
      const events = serverConnections.eventsFor(serverId)
      const api = serverConnections.apiFor(serverId)
      const generation = serverConnections.connectionFor(serverId)?.link.sessionGeneration
      const revisions = new Map<string, number>()

      const load = async (sessionId?: string) => {
        const revision = sessionId ? revisions.get(sessionId) : undefined
        try {
          const { records } = await api.sessionRecordList({ scope: 'all', includeWorktrees: true, sessionIds: sessionId ? [sessionId] : undefined })
          if (!active || serverConnections.connectionFor(serverId)?.link.sessionGeneration !== generation) return
          const restored = new Set(sessionListOutbox.entriesFor(serverId).filter(change => change.archived === false).map(change => change.sessionId))
          for (const record of records) {
            const archivedAt = record.view?.archivedAt
            if (archivedAt == null || restored.has(record.sessionId) || revisions.get(record.sessionId) !== revision) continue
            const hostLabel = scope.hostLabel(serverId, record)
            if (hostLabel) this.entries.set(JSON.stringify([serverId, record.sessionId]), { serverId, hostLabel, record, archivedAt })
          }
        } catch {
          if (active) this.failed = true
        } finally {
          if (active && !sessionId && --pending === 0) this.loading = false
        }
      }

      const update = (sessionId: string, read: boolean) => {
        revisions.set(sessionId, (revisions.get(sessionId) ?? 0) + 1)
        this.remove(serverId, sessionId)
        if (read) void load(sessionId)
      }
      void load()
      const stopView = events.subscribe('session.viewChanged', ({ sessionId, view }) => update(sessionId, view.archivedAt !== null))
      const stopShare = events.subscribe('share.changed', ({ resource }) => {
        if (resource.kind === 'session') update(resource.id, true)
      })
      const stopTitle = events.subscribe('session.titleChanged', ({ sessionId, title }) => {
        const key = JSON.stringify([serverId, sessionId])
        const entry = this.entries.get(key)
        if (entry) this.entries.set(key, { ...entry, record: { ...entry.record, customTitle: title } })
      })
      return () => { stopView(); stopShare(); stopTitle() }
    })
    return () => {
      active = false
      for (const stop of stops) stop()
      this.entries.clear()
    }
  }

  remove(serverId: string, sessionId: string): void {
    this.entries.delete(JSON.stringify([serverId, sessionId]))
  }

  private readonly rows = $derived([...this.entries.values()].sort((a, b) => b.archivedAt - a.archivedAt).map(({ serverId, hostLabel, record }) => {
    const title = record.customTitle || record.title || 'New session'
    const path = record.projectRoot || record.projectPath || '~'
    const project = (record.projectId && projectOnClient(record.projectId)?.name) || projectDirLabel(path)
    const key = JSON.stringify([serverId, hostLabel, record.projectId, path])
    const text = [title, project, path, record.projectPath, hostLabel].join(' ').toLocaleLowerCase()
    const target = { serverId, sessionId: record.sessionId, organizationId: record.organizationId, publication: record.publication }
    return { key, project, path, hostLabel, text, title, target }
  }))

  matches(query: string, limit: number) {
    const terms = query.trim().toLocaleLowerCase().split(/\s+/)
    const rows = this.rows.filter(row => terms.every(term => row.text.includes(term)))
    return { groups: Map.groupBy(rows.slice(0, limit), row => row.key), more: rows.length > limit }
  }
}
