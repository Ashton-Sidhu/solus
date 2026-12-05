import { integrationResourceWatchListRequestSchema, integrationResourceWatchStopRequestSchema } from '@solus/contracts/integrations/resource-watch'
import type { ResourceWatches } from '../../integrations/resource-watches'
import type { SolusServer } from '../server'

export function registerResourceWatchHandlers(server: SolusServer, watches: ResourceWatches): void {
  server.register('integrationResourceWatchList', ([input]) => watches.list(integrationResourceWatchListRequestSchema.parse(input).sessionId))
  server.register('integrationResourceWatchStop', ([input]) => watches.stopWatch(integrationResourceWatchStopRequestSchema.parse(input)))
}
