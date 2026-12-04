import { INSTALL_SCRIPT_URLS } from '@solus/contracts/remote-machines'
import type { HostOperatingSystem } from '@solus/contracts/types'

/** The two command tabs: macOS and Linux share the shell script; Windows takes PowerShell. */
export type InstallShell = 'unix' | 'windows'

/** The tab that opens first: PowerShell when this browser runs on Windows. */
export function defaultInstallShell(os: HostOperatingSystem | undefined): InstallShell {
  return os === 'windows' ? 'windows' : 'unix'
}

/**
 * The install with no account: it installs Solus and starts its service, as the
 * site's server command does (`apps/site/src/lib/download.ts`). The person then
 * pairs with the server (`solus pair` there).
 */
export function serverInstallCommand(shell: InstallShell): string {
  return shell === 'windows'
    ? `& ([scriptblock]::Create((irm '${INSTALL_SCRIPT_URLS.windows}'))) -Setup`
    : `curl -fsSL ${INSTALL_SCRIPT_URLS.unix} | sh -s -- --setup`
}
