import type { ConnectionsServerInfo } from '@solus/contracts/host-api'
import { forwardedHostsStore } from '../components/connections/forwarded-hosts.store.svelte'
import { hosts } from '../contexts/hosts/hosts.svelte'
import { savedEditorSshTarget, type SshTarget } from './remote-editor-link'

export function remoteEditorTarget(info: Pick<ConnectionsServerInfo, 'hostId' | 'sshTarget'>): SshTarget | undefined {
  const device = hosts.device
  const forward = device && forwardedHostsStore.hostsFor(device.id)?.find((entry) =>
    entry.hostId === info.hostId && entry.route.source === 'ssh')
  return (forward && savedEditorSshTarget(forward.sshTarget)) || info.sshTarget
}
