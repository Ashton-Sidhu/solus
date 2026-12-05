import { GUEST_RESOURCE_KINDS, type ResourceRouteKind } from '@solus/workspace-ui/contexts/app/resource-routes'
import { WebShell } from './web-shell.svelte'

export class GuestShell extends WebShell {
  protected override readonly resourceKinds: ReadonlySet<ResourceRouteKind>

  constructor(sharedKind: 'work' | 'session') {
    super()
    this.resourceKinds = sharedKind === 'work' ? new Set<ResourceRouteKind>(['work']) : GUEST_RESOURCE_KINDS
  }
}
