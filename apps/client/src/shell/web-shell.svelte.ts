import { onDestroy } from 'svelte'
import type { ClientShellContext } from '@solus/workspace-ui/contexts/app/client-shell.svelte'
import { ClientViewport } from '@solus/workspace-ui/contexts/app/client-viewport.svelte'
import {
  openResourceInWorkspace,
  WORKSPACE_RESOURCE_KINDS,
  type ResourceRoute,
  type ResourceRouteKind,
} from '@solus/workspace-ui/contexts/app/resource-routes'
import type { WorkspaceContext } from '@solus/workspace-ui/contexts/workspace/workspace.context.svelte'

export class WebShell extends ClientViewport implements ClientShellContext {
  readonly supportsLocalAttachments = false
  readonly supportsNativeSettings = false
  readonly hasInsetTitlebar = false
  protected readonly resourceKinds: ReadonlySet<ResourceRouteKind> = WORKSPACE_RESOURCE_KINDS
  protected workspace: WorkspaceContext | null = null
  visible = $state(document.visibilityState === 'visible')
  get hasWorkspace(): boolean { return this.resourceKinds.has('workspace') }
  get hasProjectPanel(): boolean { return this.hasWorkspace }
  get hasCompanionPanes(): boolean { return this.hasWorkspace }
  constructor() {
    super()
    const refreshVisibility = () => { this.visible = document.visibilityState === 'visible' }
    document.addEventListener('visibilitychange', refreshVisibility)
    onDestroy(() => document.removeEventListener('visibilitychange', refreshVisibility))
  }

  attachWorkspace(workspace: WorkspaceContext): void {
    this.workspace = workspace
  }

  canOpenResource(kind: ResourceRouteKind): boolean {
    return this.resourceKinds.has(kind)
  }

  openResource(route: ResourceRoute): void {
    if (!this.workspace || !this.canOpenResource(route.kind)) return
    openResourceInWorkspace(this.workspace, route)
  }
}
