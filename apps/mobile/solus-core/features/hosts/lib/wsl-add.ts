import type { ForwardedHost, SshAddProgress, SshAddResult, WslDistro, WslDistroList } from '@solus/contracts/remote-machines'
import type { HostApi } from '@solus/client-core/host-api'
import type { SshAddConnection } from './ssh-add'
import { forwardedReachNote } from './ssh-add'


export interface WslAddConnection {
  readonly api: Pick<HostApi, 'hostsListWslDistros' | 'hostsAddWsl'>
  readonly events: SshAddConnection['events']
}

export function distroNote(distro: WslDistro): string {
  return `${distro.isDefault ? 'Default · ' : ''}WSL ${distro.version}`
}

export async function readDistros(connection: WslAddConnection): Promise<WslDistroList> {
  return connection.api.hostsListWslDistros()
}

export async function runWslAdd(
  connection: WslAddConnection,
  distro: string,
  options: { readonly requestId: string; readonly deviceLabel: string; readonly onProgress: (progress: SshAddProgress) => void },
): Promise<SshAddResult> {
  const stop = connection.events.subscribe('host.sshProgress', (progress) => {
    if (progress.requestId === options.requestId) options.onProgress(progress)
  })
  try {
    return await connection.api.hostsAddWsl({ distro, requestId: options.requestId, deviceLabel: options.deviceLabel })
  } finally {
    stop()
  }
}

export type WslAddOutcome =
  | { kind: 'forwarded'; host: ForwardedHost; note: string }
  | { kind: 'failed'; message: string }

export function wslAddOutcome(result: SshAddResult, hostLabel: string): WslAddOutcome {
  return result.status === 'forwarded'
    ? { kind: 'forwarded', host: result.host, note: forwardedReachNote(result.host.label, hostLabel) }
    : { kind: 'failed', message: 'The host did not add the distro.' }
}
