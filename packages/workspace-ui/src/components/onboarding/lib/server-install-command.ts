import { INSTALL_SCRIPT_URLS } from '@solus/contracts/remote-machines'
import type { HostOperatingSystem } from '@solus/contracts/types'

export type InstallShell = 'unix' | 'windows'

export function defaultInstallShell(os: HostOperatingSystem | undefined): InstallShell {
  return os === 'windows' ? 'windows' : 'unix'
}

export function serverInstallCommand(shell: InstallShell): string {
  return shell === 'windows'
    ? `& ([scriptblock]::Create((irm '${INSTALL_SCRIPT_URLS.windows}'))) -Setup`
    : `curl -fsSL ${INSTALL_SCRIPT_URLS.unix} | sh -s -- --setup`
}
