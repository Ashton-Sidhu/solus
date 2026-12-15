import { useCallback, useMemo, useState, useSyncExternalStore } from 'react'
import { useFocusEffect } from '@react-navigation/native'
import type { AgentProfileKey } from '@solus/contracts/agent-profile'
import type { RemoteSkill } from '@solus/contracts/types'
import { parseSkillSource, type SkillPreviewResult, type SkillProgressEvent } from '@solus/contracts/skill-types'
import { sameNameHostAddresses } from '@solus/client-core/host-address'
import { useListened } from '@solus-mobile/app/app-context'
import { solus as app } from '../../../runtime'
import type { AgentProfileSetOutcome } from '@solus-mobile/features/settings/agent-profile-local'
import type { AgentProfileHostState } from '@solus-mobile/features/account/account-sync'
import { INTEGRATION_URL_ERROR } from '@solus/contracts/integration-types'
import { readServerSource } from '@solus/contracts/integrations/server-source'
import { useHostConnection } from '@solus-mobile/features/hosts/use-host-api'
import { errorMessage, isIntegrationUrl, probeRefusal } from '@solus-mobile/features/settings/integrations'
import {
  agentProfileParts,
  integrationEntryFromProbe,
  skillEntryFromRemote,
} from '@solus-mobile/features/settings/lib/agent-profile-entries'

export interface AgentProfileHostRow {
  hostId: string
  label: string
  address: string | null
  connected: boolean
  state: AgentProfileHostState
}



export function useAgentProfileHosts() {
  const sync = app.accountSync
  const hostStates = useListened(sync.changes, sync.hostStates)
  const registered = useListened(app.registry.changes, app.registry.hosts)
  const connectedIds = useListened(app.connections.changes, () =>
    registered.filter((host) => app.connections.state(host.id)?.readiness === 'ready').map((host) => host.id).join('\0'))
  const hosts = useMemo<AgentProfileHostRow[]>(() => {
    const connected = new Set(connectedIds.split('\0').filter(Boolean))
    const named = registered.map((host) => ({ host, label: app.connections.nameOf(host.id) ?? host.id }))
    const addresses = sameNameHostAddresses(named.map(({ host, label }) => ({ id: host.id, label, url: host.routes[0]?.url ?? '' })))
    return named.map(({ host, label }) => ({ hostId: host.id, label, address: addresses.get(host.id) ?? null, connected: connected.has(host.id), state: hostStates.get(host.id) ?? { status: null, error: null, busy: false } }))
  }, [registered, connectedIds, hostStates])

  useFocusEffect(
    useCallback(() => {
      for (const hostId of connectedIds.split('\0').filter(Boolean)) void sync.load(hostId)
    }, [sync, connectedIds]),
  )

  return { sync, hosts }
}

let skillOperations = 0

export function useAgentProfile(initialHostId: string | null = null) {
  const { sync, hosts } = useAgentProfileHosts()
  const status = useListened(sync.changes, sync.currentProfile)
  const entries = useListened(app.agentProfile.changes, app.agentProfile.entries)
  const extraInstructions = useListened(app.personal.changes, () => app.personal.current().extraInstructions)
  const modelInstructions = useListened(app.personal.changes, () => app.personal.current().modelInstructions)
  const [chosenHostId, setChosenHostId] = useState<string | null>(initialHostId)

  const parts = useMemo(() => agentProfileParts(entries), [entries])
  const connectedHosts = useMemo(() => hosts.filter((host) => host.connected), [hosts])
  const toolHost = connectedHosts.find((host) => host.hostId === chosenHostId) ?? connectedHosts[0] ?? null

  useFocusEffect(
    useCallback(() => {
      void sync.profileEngine.refresh()
    }, [sync]),
  )

  const toolConnection = () => {
    const connection = toolHost ? app.connections.connection(toolHost.hostId) : null
    if (!connection) throw new Error('Connect a host to search skills or check a server.')
    return connection
  }
  const toolApi = () => toolConnection().api

  const saveExtraInstructions = (text: string) => app.personal.set({ extraInstructions: text })

  const saveModelInstructions = (model: string, text: string) =>
    app.personal.set({ modelInstructions: { ...modelInstructions, [model]: text } })

  const removeKeys = (keys: readonly AgentProfileKey[]) => { app.agentProfile.removeKeys(keys) }

  const searchSkills = async (query: string, onProgress?: (event: SkillProgressEvent) => void): Promise<RemoteSkill[]> => {
    if (!parseSkillSource(query)) return toolApi().skillsSearch(query)
    const connection = toolConnection()
    const operationId = `skills-${Date.now()}-${++skillOperations}`
    const stop = connection.events.subscribe('skills.progressed', (event: SkillProgressEvent) => {
      if (event.operationId === operationId) onProgress?.(event)
    })
    try {
      const result = await connection.api.skillsFromSource(query, operationId)
      if (!result.ok) throw new Error(result.error)
      return result.skills
    } finally {
      stop()
    }
  }

  const toolFacts = useHostConnection(app.connections, toolHost?.hostId ?? null)?.facts
  const toolCapabilities = useSyncExternalStore(
    useCallback((listener: () => void) => toolFacts?.subscribe(listener) ?? (() => {}), [toolFacts]),
    () => toolFacts?.value('capabilities'),
  )
  const canPreviewSkills = toolCapabilities ? toolCapabilities.skillsPreview === true : null

  const popularSkills = (): Promise<RemoteSkill[]> => toolApi().skillsPopular()

  const previewSkill = (skill: RemoteSkill): Promise<SkillPreviewResult> => toolApi().skillsPreview(skill.id, skill.url)

  const hasSkill = (skill: RemoteSkill): boolean =>
    [...parts.registrySkills, ...parts.handWrittenSkills].some((entry) => entry.name === skill.name)

  const addSkill = (skill: RemoteSkill): AgentProfileSetOutcome => app.agentProfile.setEntry(skillEntryFromRemote(skill))

  const addServer = async (text: string): Promise<string | null> => {
    const source = readServerSource(text)
    if (source.kind === 'invalid') return source.reason
    if (source.kind === 'command') return 'A command runs as code on a host. In the desktop or web app, add it in Settings → Data connectors.'
    const url = source.kind === 'url' ? source.url : ''
    if (!isIntegrationUrl(url)) return INTEGRATION_URL_ERROR
    return await (async () => {
      const probe = await toolApi().integrationProbe({ url: url.trim() })
      const refusal = probeRefusal(probe)
      if (refusal) return refusal
      const entry = integrationEntryFromProbe(url, probe)
      if (!entry) return 'This address could not be checked.'
      return app.agentProfile.setEntry(entry) === 'saved' ? null : 'This server could not be added.'
    })().catch(errorMessage)
  }

  return {
    sync,
    status,
    parts,
    hosts,
    connectedHosts,
    toolHost,
    chooseToolHost: setChosenHostId,
    extraInstructions,
    saveExtraInstructions,
    modelInstructions,
    saveModelInstructions,
    removeKeys,
    searchSkills,
    canPreviewSkills,
    popularSkills,
    previewSkill,
    hasSkill,
    addSkill,
    addServer,
  }
}
