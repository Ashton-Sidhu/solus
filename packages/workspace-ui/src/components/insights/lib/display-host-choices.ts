import { serversStore } from '../../../contexts'
import { hostDisplay } from '../../../contexts/hosts/host-display.svelte'
import { turnHostServerId, type TurnHostChoice } from './turn-hosts'

export function displayHostChoices(choices: TurnHostChoice[], currentServerId: string | null) {
  const servers = serversStore.servers
  const hosts = choices.filter((choice) => choice.hostId !== undefined)
  return [
    ...choices.filter((choice) => choice.hostId === undefined),
    ...hostDisplay.rows(hosts, (choice) => choice.hostId
      ? turnHostServerId(choice.hostId, servers) ?? choice.hostId
      : currentServerId ?? ''),
  ]
}
