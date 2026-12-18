import { Building2, Cloud, FileSearch, Gauge, KeyRound, Plug, Share2, ShieldCheck, Sparkles, SquareTerminal, Webhook } from '@lucide/svelte'
import type { Via } from '@solus/contracts/analytics-events'
import type { Command } from '../../command-palette/lib/commands'
import type { SettingsTab } from '../../../contexts/workspace/routing/route-registry'
import { EMPTY_WEBHOOKS_VIEW, serializeWebhooksView } from '../../webhooks/lib/webhooks-view'
import { mcpPageRequest } from './mcp-page-request.svelte'
import { skillsPageRequest } from './skills-page-request.svelte'

export function settingsOwnerCommands(shell: { showSettings(tab: SettingsTab, via: Via): void }): Command[] {
  return [{
    id: 'open-organization-settings',
    label: 'Organization settings',
    group: 'General',
    icon: Building2,
    keywords: ['organization', 'projects', 'owner', 'team'],
    run: () => shell.showSettings('organization', 'palette'),
  }, {
    id: 'open-services',
    label: 'Services',
    group: 'General',
    icon: Plug,
    keywords: ['service', 'outside service', 'installation', 'installed', 'runs', 'revoke', 'organization'],
    run: () => shell.showSettings('services', 'palette'),
  }, {
    id: 'open-usage-settings',
    label: 'Open usage',
    group: 'General',
    icon: Gauge,
    keywords: ['usage', 'usage limits', 'usage settings', 'quota', 'limits', 'rate limit', 'remaining', 'left', 'pace', 'reset', 'subscription', 'harness', 'claude', 'codex', 'antigravity'],
    run: () => shell.showSettings('usage', 'palette'),
  }, {
    id: 'open-policy',
    label: 'Policy',
    group: 'General',
    icon: ShieldCheck,
    keywords: ['policy', 'managed', 'mdm', 'lock', 'permission', 'limit', 'insights', 'export', 'mobileconfig'],
    run: () => shell.showSettings('policy', 'palette'),
  }]
}

export function sharingAccessCommands(shell: { showSettings(tab: SettingsTab, via: Via): void }): Command[] {
  return [{
    id: 'open-sharing-access',
    label: 'Sharing & access',
    group: 'General',
    icon: Share2,
    keywords: ['sharing', 'access', 'availability', 'local only', 'reachable', 'mcp', 'outside apps', 'connected apps', 'authorized clients', 'paired devices', 'pairing', 'revoke', 'pair code'],
    run: () => shell.showSettings('sharing', 'palette'),
  }, {
    id: 'open-solus-cloud',
    label: 'Solus Cloud',
    group: 'General',
    icon: Cloud,
    keywords: ['solus cloud', 'cloud', 'account', 'sync', 'sign in', 'your hosts', 'availability', 'connected to my account', 'cloud hosts', 'cloud machines', 'organizations', 'address', 'self-hosted'],
    run: () => shell.showSettings('account', 'palette'),
  }]
}

export function webhookCommands(shell: { showSettings(tab: SettingsTab, via: Via, webhooks?: string): void }): Command[] {
  return [{
    id: 'open-webhooks',
    label: 'Open webhooks',
    group: 'General',
    icon: Webhook,
    keywords: ['webhook', 'hook', 'deliveries', 'sender', 'trigger'],
    run: () => shell.showSettings('webhooks', 'palette'),
  }, {
    id: 'new-webhook',
    label: 'New webhook',
    group: 'General',
    icon: Webhook,
    keywords: ['webhook', 'hook', 'create', 'sender', 'trigger'],
    run: () => shell.showSettings('webhooks', 'palette', serializeWebhooksView({ ...EMPTY_WEBHOOKS_VIEW, open: { kind: 'new', serverId: null } })),
  }]
}

export function vaultCommands(shell: { showSettings(tab: SettingsTab, via: Via): void }): Command[] {
  return [{
    id: 'open-vault',
    label: 'Open vault settings',
    group: 'General',
    icon: KeyRound,
    keywords: ['vault', 'secret', 'credential', 'password', 'token', 'api key', '1password', 'import'],
    run: () => shell.showSettings('vault', 'palette'),
  }]
}

export function skillCommands(shell: { showSettings(tab: SettingsTab, via: Via): void }): Command[] {
  return [{
    id: 'open-skills',
    label: 'Open skills',
    group: 'General',
    icon: Sparkles,
    keywords: ['skill', 'installed', 'remove', 'global', 'SKILL.md'],
    run: () => shell.showSettings('skills', 'palette'),
  }, {
    id: 'add-skills',
    label: 'Add skills',
    group: 'General',
    icon: Sparkles,
    keywords: ['skill', 'install', 'find', 'popular', 'skills.sh', 'npx', 'github', 'repository'],
    run: () => {
      skillsPageRequest.isAddAsked = true
      shell.showSettings('skills', 'palette')
    },
  }]
}

export function mcpCommands(shell: { showSettings(tab: SettingsTab, via: Via): void }): Command[] {
  return [{
    id: 'add-mcp-command',
    label: 'Add an MCP server',
    group: 'General',
    icon: SquareTerminal,
    keywords: ['mcp', 'stdio', 'command', 'server', 'npx', 'uvx', 'local', 'integration', 'url', 'remote', 'http', 'address'],
    run: () => {
      mcpPageRequest.askAddServer()
      shell.showSettings('mcp', 'palette')
    },
  }, {
    id: 'find-mcp-servers',
    label: 'Find MCP servers on your hosts',
    group: 'General',
    icon: FileSearch,
    keywords: ['mcp', 'server', 'found', 'config', 'claude', 'codex', 'cursor', 'vscode', 'import', 'discover', 'host'],
    run: () => {
      mcpPageRequest.view = 'found'
      shell.showSettings('mcp', 'palette')
    },
  }]
}
