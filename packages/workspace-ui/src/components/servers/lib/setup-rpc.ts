import type { IpcContext } from '@solus/contracts/types'

export function hostProviderContext(): IpcContext {
  const context = { session: { projectPath: '', workingDirectory: '' } }
  return context as IpcContext
}

export function messageFor(err: Parameters<typeof String>[0]): string {
  return err instanceof Error ? err.message : String(err)
}
