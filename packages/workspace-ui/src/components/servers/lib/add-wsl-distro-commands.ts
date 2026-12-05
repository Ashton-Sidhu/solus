import { SquareTerminal } from '@lucide/svelte'
import type { Command } from '../../command-palette/lib/commands'
import { addWslDistroStore } from '../add-wsl-distro.store.svelte'

export function addWslDistroPaletteCommands(openHosts: () => void): Command[] {
  if (!addWslDistroStore.defaultWindowsHostId) return []
  return [{
    id: 'add-wsl-distro',
    label: 'Add a WSL distro',
    group: 'Servers',
    icon: SquareTerminal,
    keywords: ['wsl', 'linux', 'ubuntu', 'distro', 'windows', 'machine', 'install'],
    run: openHosts,
  }]
}
