import { projectScopeOf, type IpcContext } from '@solus/contracts/types'
import { resolveRepoRoot } from './git-helpers'


function usableScope(ctx: IpcContext): string | null {
  const scope = projectScopeOf(ctx.session)
  return scope && scope !== '~' ? scope : null
}

export async function repoRootOrNull(ctx: IpcContext): Promise<string | null> {
  const scope = usableScope(ctx)
  return scope ? resolveRepoRoot(scope) : null
}

export async function repoRootOrScope(ctx: IpcContext): Promise<string> {
  return (await repoRootOrNull(ctx)) ?? projectScopeOf(ctx.session)
}

export async function requireRepoRoot(ctx: IpcContext, reason: string): Promise<string> {
  const root = await repoRootOrNull(ctx)
  if (!root) throw new Error(reason)
  return root
}
