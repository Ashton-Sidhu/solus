import { accountUser } from '@solus/client-core/account-user'
import { addressReachText, canShareAddress } from '@solus/client-core/host-address-sharing'
import { hostCatalog } from '@solus/client-core/host-catalog'
import type { HostFacts } from '@solus/client-core/host-facts'
import { serverConnections } from '@solus/client-core/server-connections'
import type { FoundHostAnswer } from '@solus/contracts/settings'
import { toasts } from '../../lib/toasts'
import { hosts } from '../hosts/hosts.svelte'
import { hostAvailabilityStore } from './host-availability.store.svelte'

export interface FoundHostAnswers {
  answer(hostId: string, answer: FoundHostAnswer): void
}

export function startHostAvailabilityPrompts(answers: FoundHostAnswers): () => void {
  const askedFoundHosts = new Set<string>()
  let askedOwnHost = false
  let askedOwnAddress = false

  const askFoundHosts = () => {
    if (!accountUser.isSignedIn) return
    for (const found of hostCatalog.foundHosts()) {
      if (found.answer !== 'unasked' || !found.isReachable || askedFoundHosts.has(found.hostId)) continue
      askedFoundHosts.add(found.hostId)
      toasts.show({
        id: `found-host:${found.hostId}`,
        message: `${found.label} is available. Connect it?`,
        description: 'You can use it from this device. It stays off your account until you connect it on its Access page.',
        duration: Infinity,
        closeButton: true,
        actions: [
          { label: 'Connect', onAction: () => answers.answer(found.hostId, 'connect') },
          { label: 'Not now', onAction: () => answers.answer(found.hostId, 'not-now') },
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

  const askOwnAddress = () => {
    const hostId = hosts.device?.id
    if (askedOwnAddress || !hostId || !accountUser.isSignedIn) return
    const sharing = serverConnections.connectionFor(hostId)?.facts.value('addressSharing')
    if (!sharing || sharing.answer !== 'unasked' || !canShareAddress(sharing) || !sharing.address || !sharing.reach) return
    if (hostAvailabilityStore.isUnasked(hostId) || !hosts.get(hostId).me.may('host.admin')) return
    askedOwnAddress = true
    const change = (shared: boolean) => void hostAvailabilityStore.shareAddress(hostId, shared).then((changed) => {
      const error = changed ? null : hostAvailabilityStore.sharingErrorFor(hostId)
      if (error) toasts.error(shared ? 'Could not share the address' : 'Could not save the answer', { description: error })
    })
    toasts.show({
      id: 'own-host-address',
      message: 'Share this computer’s address with your account?',
      description: `Your other signed-in devices can then open it at ${sharing.address.replace(/^https:\/\//, '')}. ${addressReachText(sharing.reach)}`,
      duration: Infinity,
      closeButton: true,
      actions: [
        { label: 'Share', onAction: () => change(true) },
        { label: 'Not now', onAction: () => change(false) },
      ],
    })
  }

  const stops: Array<() => void> = []
  const watched = new WeakSet<HostFacts>()
  const watchOwnHost = (serverId: string, facts: HostFacts) => {
    if (serverId !== hosts.device?.id || watched.has(facts) || facts.presence === 'gone') return
    watched.add(facts)
    stops.push(facts.subscribe((key) => {
      if (key === 'account' || key === 'serverInfo') askOwnHost()
      if (key === 'account' || key === 'serverInfo' || key === 'addressSharing') askOwnAddress()
    }))
    facts.ensure('account')
    facts.ensure('addressSharing')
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
    askOwnAddress()
  }))
  askFoundHosts()
  askOwnHost()
  askOwnAddress()
  return () => {
    for (const stop of stops) stop()
  }
}
