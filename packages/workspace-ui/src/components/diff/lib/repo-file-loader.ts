import type { HostApi } from '@solus/client-core/host-api'
import type { IpcContext } from '@solus/contracts/types'

export function repoFileLoader(
  api: () => HostApi,
  ctx: () => IpcContext,
): (repoRoot: string) => Promise<readonly string[] | null> {
  return async (repoRoot) => {
    const result = await api().listProjectFiles(ctx(), { cwd: repoRoot })
    return result.ok ? result.files : null
  }
}
