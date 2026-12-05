import { WSL_TARGET_PREFIX, type ForwardedHost, type WslDistro } from '@solus/contracts/remote-machines'

export function unaddedDistros(distros: readonly WslDistro[], forwarded: readonly Pick<ForwardedHost, 'sshTarget'>[]): WslDistro[] {
  const added = new Set(forwarded.map((host) => host.sshTarget))
  return distros.filter((distro) => !added.has(`${WSL_TARGET_PREFIX}${distro.name}`))
}
