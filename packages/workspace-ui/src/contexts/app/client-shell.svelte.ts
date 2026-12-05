import { createAppContext } from './create-app-context'
import type { ResourceRoute, ResourceRouteKind } from './resource-routes'
import type { WorkspaceContext } from '../workspace/workspace.context.svelte'

export interface ClientShellContext {
  readonly visible: boolean
  readonly workAreaWidth: number
  readonly workAreaHeight: number
  readonly hasInsetTitlebar: boolean
  readonly supportsLocalAttachments: boolean
  readonly supportsNativeSettings: boolean
  readonly hasProjectPanel: boolean
  readonly hasCompanionPanes: boolean
  canOpenResource(kind: ResourceRouteKind): boolean
  openResource(route: ResourceRoute): void
  attachWorkspace(workspace: WorkspaceContext): void
}

export const [getClientShellContext, setClientShellContext] =
  createAppContext<ClientShellContext>('client-shell')
