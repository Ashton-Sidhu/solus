import { z } from 'zod'

export const SECRET_REF_TTL_MS = 15 * 60 * 1000

export const SECRET_FILE_TTL_MS = 24 * 60 * 60 * 1000

export function isArtifactRenderTool(name: string | undefined): boolean {
  return !!name && name.endsWith('render_artifact')
}

export const browserActions = {
  browser_status: z.enum(['overview', 'tabs', 'capabilities', 'profiles', 'downloads', 'permissions']),
  browser_navigate: z.enum(['open', 'goto', 'back', 'forward', 'reload', 'close', 'resize', 'appearance']),
  browser_act: z.enum(['click', 'type', 'press', 'scroll', 'hover', 'select', 'drag', 'upload', 'find', 'dialog', 'wait']),
  browser_manage: z.enum(['bookmarks', 'save_bookmark', 'remove_bookmark', 'history']),
  browser_record: z.enum(['start', 'stop']),
}

export const SOLUS_TOOL_GROUPS = [
  { id: 'works', label: 'Works', tools: [
    'list_works',
    'read_work',
    'create_work',
    'update_work',
    'render_artifact',
    'read_plan',
    'comment_document',
    'reply_comment',
    'resolve_comment',
    'request_work_review',
  ] },
  { id: 'automations', label: 'Automations', tools: [
    'read_automations',
    'manage_automations',
  ] },
  { id: 'apps', label: 'Apps', tools: [
    'save_app',
    'deploy_app',
    'delete_app',
    'publish_app',
    'unpublish_app',
    'export_app',
    'preview_app',
    'checkout_app',
    'list_apps',
    'inspect_app',
    'retry_app_run',
    'set_app_signal_action',
  ] },
  { id: 'webhooks', label: 'Webhooks', tools: [
    'read_webhooks',
    'manage_webhooks',
  ] },
  { id: 'hosts', label: 'Hosts', tools: [
    'solus_host_list',
    'solus_host_add',
    'solus_host_create',
    'solus_host_start',
    'solus_host_stop',
    'solus_host_restart',
    'solus_host_update',
    'solus_host_check',
    'solus_host_remove',
    'solus_host_delete',
  ] },
  { id: 'connections', label: 'Connections', tools: [
    'connection_status',
    'connect_integration',
    'solus_mcp_server_add',
    'solus_mcp_servers_read',
    'solus_mcp_server_update',
  ] },
  { id: 'organization', label: 'Organization', tools: [
    'list_organization_members',
    'read_organization_policy',
    'update_organization_policy',
  ] },
  { id: 'sharing', label: 'Sharing', tools: [
    'read_sharing',
    'share',
    'create_share_link',
    'remove_share_link',
  ] },
  { id: 'insights', label: 'Insights', tools: [
    'query_insights',
  ] },
  { id: 'config', label: 'Configuration', tools: [
    'solus_config_read',
    'solus_config_update',
    'solus_theme_read',
    'solus_theme_update',
  ] },
  { id: 'browser', label: 'Browser', tools: [
    'browser_status',
    'browser_navigate',
    'browser_snapshot',
    'browser_act',
    'browser_manage',
    'browser_record',
    'browser_evaluate',
  ] },
  { id: 'devices', label: 'Devices', tools: [
    'device_list',
    'device_open',
    'device_screenshot',
    'device_close',
    'device_install',
  ] },
  { id: 'sessions', label: 'Sessions', tools: [
    'pending_request',
    'request_secret',
    'vault_agent',
    'list_agent_targets',
    'solus_session_search',
    'solus_session_read',
    'read_session_exchange',
    'solus_session_start',
    'solus_session_send',
    'solus_session_stop',
    'solus_session_fork',
    'continue_on_host',
    'solus_feedback',
    'solus_session_organize',
    'solus_session_queue',
    'solus_session_list',
    'watch_pull_request',
    'list_thread_pull_requests',
    'pull_request_read',
    'pull_request_list',
    'pull_request_create',
    'pull_request_update',
    'pull_request_respond',
    'pull_request_review',
    'pull_request_merge',
    'ci_logs',
    'ci_rerun',
    'pull_request_guide_read',
    'pull_request_guide_write',
    'pull_request_guide_publish',
    'unlink',
    'list_links',
    'link',
    'background_wait',
    'solus_checkout_status',
    'solus_checkout_move',
    'attach_folder',
  ] },
  { id: 'projects', label: 'Projects', tools: [
    'solus_project_list',
    'solus_project_read',
    'solus_project_create',
    'solus_project_update',
    'solus_project_delete',
  ] },
  { id: 'tasks', label: 'Issues', tools: [
    'list_issues',
    'read_issue',
    'update_issue_status',
    'create_issue',
    'comment_issue',
  ] },
] as const

export type ConfigurableSolusToolName = (typeof SOLUS_TOOL_GROUPS)[number]['tools'][number]
export type SolusToolPreferences = Partial<Record<ConfigurableSolusToolName, boolean>>

export const CONFIGURABLE_SOLUS_TOOL_NAMES = SOLUS_TOOL_GROUPS.flatMap((group) => [...group.tools])

const SOLUS_TOOL_CALL_ALIASES = new Map<string, ConfigurableSolusToolName>([
  ['read_config', 'solus_config_read'],
  ['update_config', 'solus_config_update'],
  ['read_solus_config', 'solus_config_read'],
  ['update_solus_config', 'solus_config_update'],
  ['read_theme', 'solus_theme_read'],
  ['update_theme', 'solus_theme_update'],
  ['add_mcp_server', 'solus_mcp_server_add'],
  ['read_mcp_servers', 'solus_mcp_servers_read'],
  ['update_mcp_server', 'solus_mcp_server_update'],
  ['list_projects', 'solus_project_list'],
  ['read_project', 'solus_project_read'],
  ['create_project', 'solus_project_create'],
  ['update_project', 'solus_project_update'],
  ['delete_project', 'solus_project_delete'],
  ['list_sessions', 'solus_session_list'],
  ['search_sessions', 'solus_session_search'],
  ['read_session', 'solus_session_read'],
  ['start_sessions', 'solus_session_start'],
  ['send_session', 'solus_session_send'],
  ['stop_session', 'solus_session_stop'],
  ['fork_session', 'solus_session_fork'],
  ['organize_session', 'solus_session_organize'],
  ['queue_session', 'solus_session_queue'],
  ['checkout_status', 'solus_checkout_status'],
  ['move_checkout', 'solus_checkout_move'],
  ['list_hosts', 'solus_host_list'],
  ['add_host', 'solus_host_add'],
  ['create_host', 'solus_host_create'],
  ['start_host', 'solus_host_start'],
  ['stop_host', 'solus_host_stop'],
  ['restart_host', 'solus_host_restart'],
  ['update_host', 'solus_host_update'],
  ['check_host', 'solus_host_check'],
  ['remove_host', 'solus_host_remove'],
  ['delete_host', 'solus_host_delete'],
])

export function solusToolCallName(name: string): string {
  return SOLUS_TOOL_CALL_ALIASES.get(name) ?? name
}

const RENAMED_SOLUS_TOOLS = {
  ...Object.fromEntries(SOLUS_TOOL_CALL_ALIASES),
  browser_tabs: 'browser_status',
  browser_capabilities: 'browser_status',
  browser_profiles: 'browser_status',
  browser_downloads: 'browser_status',
  browser_permissions: 'browser_status',
  browser_open: 'browser_navigate',
  browser_close: 'browser_navigate',
  browser_resize: 'browser_navigate',
  browser_set_appearance: 'browser_navigate',
  browser_click: 'browser_act',
  browser_type: 'browser_act',
  browser_press: 'browser_act',
  browser_scroll: 'browser_act',
  browser_hover: 'browser_act',
  browser_select: 'browser_act',
  browser_drag: 'browser_act',
  browser_upload: 'browser_act',
  browser_find: 'browser_act',
  browser_dialog: 'browser_act',
  browser_wait_for: 'browser_act',
  browser_bookmarks: 'browser_manage',
  browser_history: 'browser_manage',
  browser_record_start: 'browser_record',
  browser_record_stop: 'browser_record',
  find_works: 'list_works',
  list_automations: 'read_automations',
  read_automation: 'read_automations',
  list_automation_runs: 'read_automations',
  create_automation: 'manage_automations',
  update_automation: 'manage_automations',
  delete_automation: 'manage_automations',
  run_automation: 'manage_automations',
  list_webhooks: 'read_webhooks',
  read_webhook_delivery: 'read_webhooks',
  dry_run_webhook: 'read_webhooks',
  create_webhook: 'manage_webhooks',
  update_webhook: 'manage_webhooks',
  delete_webhook: 'manage_webhooks',
  rotate_webhook: 'manage_webhooks',
  pull_request_artifact_list: 'pull_request_read',
  pull_request_artifact_read: 'pull_request_read',
  pull_request_artifact_publish: 'pull_request_update',
  pull_request_artifact_delete: 'pull_request_update',
} satisfies Readonly<Record<string, ConfigurableSolusToolName>>

const renamedSwitches = new Map<string, ConfigurableSolusToolName>(Object.entries(RENAMED_SOLUS_TOOLS))

export function withRenamedSolusTools(switches: Readonly<Record<string, boolean>>) {
  const next: Record<string, boolean> = {}
  for (const [name, enabled] of Object.entries(switches)) {
    if (!renamedSwitches.has(name)) next[name] = enabled
  }
  for (const [name, enabled] of Object.entries(switches)) {
    const renamed = renamedSwitches.get(name)
    if (renamed) next[renamed] = (next[renamed] ?? true) && enabled
  }
  return next
}

// Short forms share their underlying session switches, including managed policies.
export function sessionToolSwitch(name: string): string {
  switch (name) {
    case 'delegate_task': return 'solus_session_start'
    case 'task_status': return 'read_session_exchange'
    case 'task_cancel': return 'solus_session_stop'
    default: return name
  }
}

export function isSolusToolEnabled(name: string, preferences: SolusToolPreferences): boolean {
  const setting = sessionToolSwitch(name)
  return !Object.entries(preferences).some(([toolName, enabled]) => toolName === setting && !enabled)
}

export const SOLUS_AGENT_TOOL_NAMES = [
  ...CONFIGURABLE_SOLUS_TOOL_NAMES,
  'delegate_task', 'task_status', 'task_cancel',
  'submit_review_guide',
] as const

export type SolusAgentToolName = (typeof SOLUS_AGENT_TOOL_NAMES)[number]

const BY_NAME = new Map<string, SolusAgentToolName>([
  ...SOLUS_AGENT_TOOL_NAMES.map((name): [string, SolusAgentToolName] => [name, name]),
  ...Object.entries(RENAMED_SOLUS_TOOLS),
])

export function solusAgentToolName(name: string): SolusAgentToolName | null {
  const bare = name.replace(/^mcp__solus(?:-direct)?__/, '')
  return BY_NAME.get(bare) ?? null
}
