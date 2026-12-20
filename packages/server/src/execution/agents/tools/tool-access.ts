import { z } from 'zod'
import type { CallToolRequest } from '@modelcontextprotocol/server'
import { HOST_USE, type Permission, type ResourceActionPath, type ResourceKind } from '@solus/contracts/permissions'
import type { SolusAgentToolName } from '@solus/contracts/agent-tools'
import type { AppAccess } from '@solus/contracts/host-api'
import type { AccessResource } from '../../../admission/access'
import type { Principal } from '../../../admission/principal'
import { toolActionRefusal } from '../../../admission/workspace-tool-authority'
import type { AgentTool } from './agent-tool'

export type ToolAccess =
  | { permission: Permission }
  | { action: ResourceActionPath; resource: ToolResource }
  | { byAction: (action: string | undefined) => ToolAccess }

type ToolCallInput = CallToolRequest['params']['arguments'] | Parameters<AgentTool['execute']>[0]

type ToolResource = (input: ToolCallInput, callerSessionId: string | undefined) => AccessResource | null

function inputId(kind: ResourceKind, field: string): ToolResource {
  const schema = z.object({ [field]: z.string().min(1) })
  return (input) => {
    const parsed = schema.safeParse(input)
    return parsed.success ? { kind, id: parsed.data[field]! } : null
  }
}

const callerSession: ToolResource = (_input, callerSessionId) => callerSessionId ? { kind: 'session', id: callerSessionId } : null

const sessionIdOrCaller: ToolResource = (input, callerSessionId) => inputId('session', 'session_id')(input, callerSessionId) ?? callerSession(input, callerSessionId)

const commentTarget: ToolResource = (input) => {
  const target = inputId('work', 'target_id')(input, undefined)
  if (!target || !target.id.includes('__')) return target
  return { kind: 'session', id: target.id.slice(0, target.id.indexOf('__')) }
}

const hostUse = { permission: HOST_USE } as const
const gitWrite = { permission: 'host.git.write' } as const
const work = (action: ResourceActionPath): ToolAccess => ({ action, resource: inputId('work', 'work_id') })
const automation = (action: ResourceActionPath): ToolAccess => ({ action, resource: inputId('automation', 'automation_id') })
const webhook = (action: ResourceActionPath): ToolAccess => ({ action, resource: inputId('webhook', 'webhook_id') })
const ownSession = (action: ResourceActionPath): ToolAccess => ({ action, resource: callerSession })

const actionSchema = z.object({ action: z.string() })

function ruleOfCall(access: ToolAccess, input: ToolCallInput): ToolAccess {
  if (!('byAction' in access)) return access
  const parsed = actionSchema.safeParse(input)
  return ruleOfCall(access.byAction(parsed.success ? parsed.data.action : undefined), input)
}

export const TOOL_ACCESS = {
  list_works: hostUse,
  read_work: work('read'),
  create_work: hostUse,
  update_work: work('edit'),
  render_artifact: hostUse,
  read_plan: { action: 'read.transcript', resource: inputId('session', 'session_id') },
  comment_document: { action: 'comment', resource: commentTarget },
  reply_comment: { action: 'comment', resource: commentTarget },
  resolve_comment: { action: 'comment', resource: commentTarget },
  request_work_review: work('edit'),
  read_automations: { byAction: (action) => action === 'list' ? hostUse : automation('read') },
  manage_automations: { byAction: (action) => action === 'create' ? hostUse : automation(action === 'run' ? 'drive' : 'edit') },
  save_app: hostUse,
  deploy_app: hostUse,
  delete_app: hostUse,
  publish_app: hostUse,
  unpublish_app: hostUse,
  export_app: hostUse,
  preview_app: hostUse,
  checkout_app: hostUse,
  list_apps: hostUse,
  inspect_app: hostUse,
  retry_app_run: hostUse,
  set_app_signal_action: hostUse,
  read_webhooks: { byAction: (action) => action === 'list' ? hostUse : webhook('read') },
  manage_webhooks: { byAction: (action) => action === 'create' ? hostUse : webhook('edit') },
  solus_host_list: { permission: 'host.connect' },
  solus_host_add: { permission: 'host.local.reach' },
  solus_host_remove: { permission: 'host.local.reach' },
  solus_host_create: hostUse,
  solus_host_start: hostUse,
  solus_host_stop: hostUse,
  solus_host_restart: hostUse,
  solus_host_update: hostUse,
  solus_host_check: hostUse,
  solus_host_delete: hostUse,
  list_organization_members: hostUse,
  read_organization_policy: hostUse,
  update_organization_policy: hostUse,
  read_sharing: hostUse,
  share: hostUse,
  create_share_link: hostUse,
  remove_share_link: hostUse,
  connection_status: { permission: 'host.connect' },
  connect_integration: hostUse,
  solus_mcp_server_add: hostUse,
  solus_mcp_servers_read: hostUse,
  solus_mcp_server_update: hostUse,
  query_insights: hostUse,
  solus_config_read: { permission: 'host.connect' },
  solus_config_update: { permission: 'host.connect' },
  solus_theme_read: { permission: 'host.connect' },
  solus_theme_update: { permission: 'host.connect' },
  browser_status: hostUse,
  browser_bookmarks: hostUse,
  browser_find: hostUse,
  browser_capabilities: hostUse,
  browser_history: hostUse,
  browser_tabs: hostUse,
  browser_downloads: hostUse,
  browser_profiles: hostUse,
  browser_permissions: hostUse,
  browser_open: hostUse,
  browser_close: hostUse,
  browser_navigate: hostUse,
  browser_resize: hostUse,
  browser_set_appearance: hostUse,
  browser_snapshot: hostUse,
  browser_record_start: hostUse,
  browser_record_stop: hostUse,
  browser_click: hostUse,
  browser_hover: hostUse,
  browser_type: hostUse,
  browser_select: hostUse,
  browser_press: hostUse,
  browser_scroll: hostUse,
  browser_drag: hostUse,
  browser_upload: hostUse,
  browser_dialog: hostUse,
  browser_evaluate: hostUse,
  browser_wait_for: hostUse,
  device_list: hostUse,
  device_open: ownSession('drive.devices'),
  device_screenshot: ownSession('drive.devices'),
  device_close: ownSession('drive.devices'),
  device_install: ownSession('drive.devices'),
  pending_request: { byAction: (action) => ({
    action: action === 'respond' ? 'drive.approve' : 'read.transcript',
    resource: inputId('session', 'session_id'),
  }) },
  request_secret: ownSession('drive.prompt'),
  vault_agent: ownSession('drive.prompt'),
  list_agent_targets: { permission: 'host.agents.read' },
  solus_session_search: { permission: 'host.sessions.read' },
  solus_session_read: { action: 'read.transcript', resource: inputId('session', 'session_id') },
  read_session_exchange: ownSession('read.transcript'),
  solus_session_start: { permission: 'host.sessions.start' },
  solus_session_send: { action: 'drive.prompt', resource: inputId('session', 'session_id') },
  solus_session_stop: { action: 'drive.prompt', resource: sessionIdOrCaller },
  solus_session_fork: { action: 'drive.prompt', resource: sessionIdOrCaller },
  continue_on_host: ownSession('drive.prompt'),
  solus_feedback: ownSession('drive.prompt'),
  solus_session_organize: { action: 'edit', resource: sessionIdOrCaller },
  solus_session_queue: { action: 'drive.prompt', resource: sessionIdOrCaller },
  solus_session_list: { permission: 'host.sessions.read' },
  watch_pull_request: ownSession('edit'),
  list_thread_pull_requests: hostUse,
  pull_request_read: hostUse,
  pull_request_list: hostUse,
  pull_request_create: gitWrite,
  pull_request_update: gitWrite,
  pull_request_respond: gitWrite,
  pull_request_review: gitWrite,
  pull_request_merge: gitWrite,
  ci_logs: hostUse,
  ci_rerun: gitWrite,
  pull_request_guide_read: hostUse,
  pull_request_guide_write: hostUse,
  pull_request_guide_publish: gitWrite,
  pull_request_artifact_list: hostUse,
  pull_request_artifact_read: hostUse,
  pull_request_artifact_publish: gitWrite,
  pull_request_artifact_delete: gitWrite,
  unlink: { action: 'edit', resource: sessionIdOrCaller },
  list_links: { action: 'read.transcript', resource: sessionIdOrCaller },
  link: { action: 'edit', resource: sessionIdOrCaller },
  background_wait: ownSession('drive.prompt'),
  solus_checkout_status: ownSession('read.transcript'),
  solus_checkout_move: ownSession('drive.prompt'),
  attach_folder: ownSession('drive.prompt'),
  solus_project_list: hostUse,
  solus_project_read: hostUse,
  solus_project_create: hostUse,
  solus_project_update: hostUse,
  solus_project_delete: hostUse,
  list_issues: hostUse,
  read_issue: hostUse,
  update_issue_status: hostUse,
  create_issue: hostUse,
  comment_issue: hostUse,
  submit_review_guide: hostUse,
} as const satisfies Record<SolusAgentToolName, ToolAccess>

const ACCESS_BY_NAME: ReadonlyMap<string, ToolAccess> = new Map(Object.entries(TOOL_ACCESS))

export const APP_TOOLS = {
  list_works: 'read',
  read_work: 'read',
  create_work: 'write',
  update_work: 'write',
  solus_project_list: 'read',
  solus_project_read: 'read',
  list_issues: 'read',
  read_issue: 'read',
  update_issue_status: 'write',
  comment_issue: 'write',
  read_automations: 'read',
  manage_automations: 'write',
  solus_host_list: 'read',
  list_agent_targets: 'read',
  solus_session_search: 'read',
  solus_session_read: 'read',
  solus_session_start: 'write',
  solus_session_send: 'write',
  read_session_exchange: 'read',
  solus_session_stop: 'write',
  solus_session_organize: 'write',
  link: 'write',
  unlink: 'write',
  list_links: 'read',
  pull_request_read: 'read',
  pull_request_list: 'read',
  ci_logs: 'read',
  list_thread_pull_requests: 'read',
  pull_request_guide_read: 'read',
  pull_request_artifact_list: 'read',
  pull_request_artifact_read: 'read',
  pull_request_update: 'write',
  pull_request_respond: 'write',
  pull_request_review: 'write',
  pull_request_merge: 'write',
  ci_rerun: 'write',
} as const satisfies Partial<Record<SolusAgentToolName, 'read' | 'write'>>

const APP_TOOL_EFFECTS: ReadonlyMap<string, 'read' | 'write'> = new Map(Object.entries(APP_TOOLS))

export function appToolHints(name: string): { readOnlyHint: boolean } {
  return { readOnlyHint: APP_TOOL_EFFECTS.get(name) === 'read' }
}

export function appToolRefusal(tool: Pick<AgentTool, 'name' | 'requiresApproval'>, access: AppAccess): string | null {
  const effect = APP_TOOL_EFFECTS.get(tool.name)
  if (!effect) return `${tool.name} is only for an agent inside a Solus session.`
  if (effect === 'write' && access === 'read') return `${tool.name} changes records, and this app was approved to read only. Connect it again with write access.`
  if (tool.requiresApproval && access !== 'full') return `${tool.name} needs approval, and this app was approved without full access. Connect it again with full access.`
  return null
}

export function appOperationRefusal(toolName: string, kind: 'query' | 'mutation', requiresApproval: boolean, access: AppAccess): string | null {
  if (kind === 'mutation' && access === 'read') return `${toolName} changes the app's records, and this app was approved to read only. Connect it again with write access.`
  if (requiresApproval && access !== 'full') return `${toolName} asks the user first, and this app was approved without full access. Connect it again with full access, or change the operation on the app's Manage page.`
  return null
}

export function toolAccessOf(tool: Pick<AgentTool, 'name' | 'access'>): ToolAccess | undefined {
  return ACCESS_BY_NAME.get(tool.name) ?? tool.access
}

export async function toolAccessRefusal(tool: Pick<AgentTool, 'name' | 'access'>, input: ToolCallInput, callerSessionId: string | undefined, principal: Principal): Promise<string | null> {
  const rule = toolAccessOf(tool)
  if (!rule) return `${tool.name} has no access rule.`
  const access = ruleOfCall(rule, input)
  if ('byAction' in access) return `${tool.name} has no access rule.`
  return 'permission' in access
    ? toolActionRefusal(tool.name, principal, access.permission, null)
    : toolActionRefusal(tool.name, principal, access.action, access.resource(input, callerSessionId))
}
