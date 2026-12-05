import type { SolusAPI } from '@solus/contracts/host-api'
import type { Principal } from '../../../admission/principal'
import { workspaceToolAuthority } from '../../../admission/workspace-tool-authority'
import type { AgentToolContext } from './agent-tool'
import type { PersonRpcHost } from './person-rpc'

export interface ProjectToolCaller {
  clientId: string
  principal: Principal
  abortSignal: AbortSignal
}

export interface ProjectToolHost {
  create(request: Parameters<SolusAPI['setupCreateProject']>[0], caller: ProjectToolCaller): ReturnType<SolusAPI['setupCreateProject']>
  adopt(sessionId: string, path: string, addToCodebase: boolean): Promise<{ addedToCodebase: boolean }>
  rpc: PersonRpcHost
}

let host: ProjectToolHost | null = null

export function setProjectToolHost(next: ProjectToolHost | null): void {
  host = next
}

export function projectToolHost(): ProjectToolHost | null {
  return host
}

export async function createFolder(request: Parameters<SolusAPI['setupCreateProject']>[0], context: AgentToolContext): Promise<string> {
  const principal = workspaceToolAuthority()
  if (!principal || !host) throw new Error('Solus cannot make a folder on this host.')
  const result = await host.create(request, { principal, clientId: `agent:${context.sessionId() ?? context.provider}`, abortSignal: context.abortSignal })
  return result.path
}

export async function addToSession(paths: readonly string[], context: AgentToolContext): Promise<{ sessionFolders: string[]; sessionFolderError?: string }> {
  const sessionId = context.sessionId()
  const sessionFolders: string[] = []
  if (!sessionId || !host) return { sessionFolders }
  try {
    for (const path of paths) {
      await host.adopt(sessionId, path, false)
      sessionFolders.push(path)
    }
    return { sessionFolders }
  } catch (error) {
    return { sessionFolders, sessionFolderError: error instanceof Error ? error.message : String(error) }
  }
}
