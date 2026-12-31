import { shareResourceSchema, shareSetLinkRequestSchema, shareSetRequestSchema } from '@solus/contracts/sharing'
import type { ShareManager } from '../../sharing/share-manager'
import { timeShareCall } from '../../sharing/share-timing'
import type { SolusServer } from '../server'

export function registerSharingHandlers(server: SolusServer, deps: { shares: ShareManager }): void {
  server.register('shareGet', (args, ctx) => {
    const resource = shareResourceSchema.parse(args[0].resource)
    return timeShareCall('shareGet', resource, () => deps.shares.list(resource, ctx.principal))
  })
  server.register('shareSet', (args, ctx) => {
    const request = shareSetRequestSchema.parse(args[0])
    return timeShareCall('shareSet', request.resource, () => deps.shares.setEntries(request, ctx.principal))
  })
  server.register('shareSetLink', (args, ctx) => {
    const request = shareSetLinkRequestSchema.parse(args[0])
    return timeShareCall('shareSetLink', request.resource, () => deps.shares.setLink(request, ctx.principal))
  })
  server.register('shareSessionLinks', (_args, ctx) => deps.shares.sessionLinks(ctx.principal))
}
