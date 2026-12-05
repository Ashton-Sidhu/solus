import { AppWindow, Copy, Share2 } from '@lucide/svelte'
import type { Component } from 'svelte'

export type HostMenuAccessAction = 'connect-apps' | 'copy-mcp-address' | 'sharing-access'

export const HOST_MENU_ACCESS_ITEMS = [
  { action: 'connect-apps', label: 'Use Solus in other apps…', icon: AppWindow, needsAnswer: true },
  { action: 'copy-mcp-address', label: 'Copy MCP address', icon: Copy, needsAnswer: true },
  { action: 'sharing-access', label: 'Sharing & access', icon: Share2, needsAnswer: false },
] as const satisfies readonly { action: HostMenuAccessAction; label: string; icon: Component; needsAnswer: boolean }[]
