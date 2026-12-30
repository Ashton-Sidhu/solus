import { PersonalSettingsHosts, personalSettingsHomeId } from '@solus/client-core/host-personal-settings'
import { agentProfileHomeHost } from '@solus/client-core/agent-profile-sync'
import type { DocumentSyncStorage } from '@solus/client-core/document-sync'
import type { PersonalDocumentKind, PersonalSettingsDocument } from '@solus/contracts/settings'
import type { HostConnection } from '../hosts/host-connections'
import type { Listeners } from '../../lib/listeners'
import type { AgentProfileLocalStore } from './agent-profile-local'
import type { PersonalSettingsStore } from './personal-settings'

export interface PersonalDocumentHostsDeps {
  personal: PersonalSettingsStore
  agentProfile: AgentProfileLocalStore
  readyConnections(): HostConnection[]
  connectionChanges: Listeners
  defaultHostId(): string | null
  settingsCopyChanges: Listeners
  storage: DocumentSyncStorage
  onPersonalChange?(hostId: string | null, before: PersonalSettingsDocument): void
}

export function followPersonalDocumentHosts(deps: PersonalDocumentHostsDeps): () => void {
  const { personal, agentProfile } = deps
  const homeHostId = () => personalSettingsHomeId({ deviceHostId: null, defaultServerId: deps.defaultHostId() })
  const shownHostId = () => personal.settingsHostId ?? homeHostId()
  const readyConnection = (hostId: string) => deps.readyConnections().find((connection) => connection.hostId === hostId) ?? null
  const settings = new PersonalSettingsHosts({
    readyHosts: () => deps.readyConnections().map((connection) => ({ hostId: connection.hostId, api: connection.api })),
    homeHostId: shownHostId,
    isSignedIn: () => personal.isSignedIn,
    document: () => personal.document(),
    adoptHostCopy: (copy) => personal.adoptHostCopy(copy),
    storage: deps.storage,
  })
  const profile = agentProfileHomeHost({
    homeHostId: () => agentProfile.isSignedIn ? null : homeHostId(),
    apiFor: (hostId) => readyConnection(hostId)?.api ?? null,
    document: () => agentProfile.document(),
    adopt: (entries) => agentProfile.adoptHostCopy(entries),
    storage: deps.storage,
  })
  const hostChanged = (hostId: string, kind: PersonalDocumentKind) => {
    if (kind === 'settings') settings.hostChanged(hostId)
    else if (kind === 'agent-profile') profile.hostChanged(hostId)
  }
  let listening: { connection: HostConnection; stop: () => void } | null = null
  const followHomeEvents = () => {
    const homeId = settings.homeHostId
    const connection = homeId ? readyConnection(homeId) : null
    if (listening?.connection === connection) return
    listening?.stop()
    listening = connection
      ? { connection, stop: connection.events.subscribe('personalDocument.changed', ({ kind }) => hostChanged(connection.hostId, kind)) }
      : null
  }
  const refresh = () => {
    settings.refresh()
    profile.refresh()
    personal.setHomeHostId(settings.homeHostId)
    followHomeEvents()
  }
  const stops = [
    deps.connectionChanges.subscribe(refresh),
    personal.settingsHostChanges.subscribe(refresh),
    deps.settingsCopyChanges.subscribe(() => {
      settings.accountChanged()
      profile.forget()
      refresh()
    }),
    personal.onLocalChange((change, before) => {
      if (personal.isSignedIn) return
      settings.recordLocalChange(change)
      deps.onPersonalChange?.(settings.homeHostId, before)
    }),
    agentProfile.onLocalChange((change) => { if (!agentProfile.isSignedIn) profile.recordLocalChange(change) }),
  ]
  refresh()
  return () => {
    for (const stop of stops) stop()
    listening?.stop()
  }
}
