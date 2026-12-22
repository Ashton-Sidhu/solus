import type { SolusAPI } from '@solus/contracts/host-api'
import { workspaceToolAuthority } from '../../../admission/workspace-tool-authority'
import type { AgentToolContext, AgentToolResult } from './agent-tool'
import { projectToolHost, type ProjectToolCaller } from './project-tools'

export type PersonRpcMethod =
  | 'listFolders' | 'projectConfigLoad' | 'projectConfigSave' | 'untrackProject'
  | 'projectList' | 'projectSave' | 'projectMemberFolders' | 'projectScanFolder'
  | 'sharedProjectDirectory' | 'sharedProjectCreate' | 'sharedProjectUpdate' | 'sharedProjectDelete' | 'projectSetUp'
  | 'personalSettingsGet'
  | 'shareGet' | 'shareSet' | 'shareSetLink' | 'shareLinkOrigin'
  | 'hostSelfTest' | 'hostResources' | 'hostDiagnostics' | 'hostCpuProfile' | 'serverGetCapabilities' | 'environmentNameSet'

export type PersonRpcHost = { [M in PersonRpcMethod]: (args: Parameters<SolusAPI[M]>, caller: ProjectToolCaller) => ReturnType<SolusAPI[M]> }

export type PersonCall = <M extends PersonRpcMethod>(method: M, ...args: Parameters<SolusAPI[M]>) => ReturnType<SolusAPI[M]>

export async function asPerson(toolName: string, context: AgentToolContext, run: (call: PersonCall) => Promise<AgentToolResult>): Promise<AgentToolResult> {
  const person = personCall(toolName, context)
  if ('error' in person) return { ok: false, text: person.error }
  try {
    return await run(person.call)
  } catch (error) {
    return { ok: false, text: error instanceof Error ? error.message : String(error) }
  }
}

export function personCall(toolName: string, context: AgentToolContext): { call: PersonCall } | { error: string } {
  const principal = workspaceToolAuthority()
  if (!principal) return { error: `${toolName} requires an admitted Solus turn.` }
  const bound = projectToolHost()?.rpc
  if (!bound) return { error: `${toolName} is not available on this host.` }
  const caller: ProjectToolCaller = { principal, clientId: `agent:${context.sessionId() ?? context.provider}`, abortSignal: context.abortSignal }
  return { call: (method, ...args) => bound[method](args, caller) }
}
