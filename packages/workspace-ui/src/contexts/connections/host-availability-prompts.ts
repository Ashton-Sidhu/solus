import { accountUser } from '@solus/client-core/account-user'
import { hostCatalog } from '@solus/client-core/host-catalog'
import type { HostFacts } from '@solus/client-core/host-facts'
import { serverConnections } from '@solus/client-core/server-connections'
import type { FoundHostAnswer } from '@solus/contracts/settings'
import { toasts } from '../../lib/toasts'
import { hosts } from '../hosts/hosts.svelte'
import { hostAvailabilityStore } from './host-availability.store.svelte'

export interface FoundHostAnswers {
  answer(installationId: string, answer: FoundHostAnswer): void
}

export function startHostAvailabilityPrompts(answers: FoundHostAnswers): () => void {
  const askedFoundHosts = new Set<string>()
  let askedOwnHost = false

  const askFoundHosts = () => {
    if (!accountUser.isSignedIn) return
    for (const found of hostCatalog.foundHosts()) {
      if (found.answer !== 'unasked' || askedFoundHosts.has(found.installationId)) continue
      askedFoundHosts.add(found.installationId)
      toasts.show({
        id: `found-host:${found.installationId}`,
        message: `${found.label} is available. Connect it?`,
        description: 'You can use it from this device. It stays off your account until you connect it on its Access page.',
        duration: Infinity,
        closeButton: true,
        actions: [
          { label: 'Connect', onAction: () => answers.answer(found.installationId, 'connect') },
          { label: 'Not now', onAction: () => answers.answer(found.installationId, 'not-now') },
        ],
      })
    }
  }

  const askOwnHost = () => {
    const hostId = hosts.device?.id
    if (askedOwnHost || !hostId || !accountUser.isSignedIn) return
    if (!hostAvailabilityStore.isUnasked(hostId) || !hosts.get(hostId).me.may('host.admin')) return
    askedOwnHost = true
    toasts.show({
      id: 'own-host-connect',
      message: 'Connect this computer to your account?',
      description: 'Your sessions on this computer will sync to Solus Cloud. You can change this on its Access page.',
      duration: Infinity,
      closeButton: true,
      actions: [
        { label: 'Connect', onAction: () => void hostAvailabilityStore.connect(hostId).catch((error) => toasts.error(error instanceof Error ? error.message : String(error))) },
        { label: 'Not now', onAction: () => void hostAvailabilityStore.disconnect(hostId).catch((error) => toasts.error(error instanceof Error ? error.message : String(error))) },
      ],
    })
  }

  const stops: Array<() => void> = []
  const watched = new WeakSet<HostFacts>()
  const watchOwnHost = (serverId: string, facts: HostFacts) => {
    if (serverId !== hosts.device?.id || watched.has(facts) || facts.presence === 'gone') return
    watched.add(facts)
    stops.push(facts.subscribe((key) => { if (key === 'account' || key === 'serverInfo') askOwnHost() }))
    facts.ensure('account')
    facts.ensure('serverInfo')
  }

  const ownHostId = hosts.device?.id
  const ownFacts = ownHostId ? serverConnections.connectionFor(ownHostId)?.facts : undefined
  if (ownHostId && ownFacts) watchOwnHost(ownHostId, ownFacts)
  stops.push(serverConnections.onConnectionCreated((connection) => watchOwnHost(connection.serverId, connection.facts)))
  stops.push(hostCatalog.onChange(askFoundHosts))
  stops.push(accountUser.subscribe(() => {
    askFoundHosts()
    askOwnHost()
  }))
  askFoundHosts()
  askOwnHost()
  return () => {
    for (const stop of stops) stop()
  }
}
