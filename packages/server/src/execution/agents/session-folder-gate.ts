import type { SessionFolder } from '@solus/contracts/codebases'
import type { PermissionMode } from '@solus/contracts/types'

export interface SessionFolderGate {
  modeOf(sessionId: string): PermissionMode | undefined
  grantedFolderOf(sessionId: string, path: string): string | null
  attachUnasked(sessionId: string, path: string): Promise<string | null>
  checkpointTargets(sessionId: string): SessionFolder[]
  attachAllowed(sessionId: string, paths: readonly string[]): void
}
