import type { HostLoadWatch } from '../../host/host-load'
import type { HostResourceReader } from '../../host/host-resources'
import type { ResourceTelemetry } from '../../host/resource-telemetry'
import type { HandlerCtx, SolusServer } from '../server'

export interface HostResourceHandlerDeps {
  uptime: { readonly alwaysOn: boolean | undefined }
  reader: HostResourceReader
  telemetry: ResourceTelemetry
  load: HostLoadWatch
}

export function registerHostResourceHandlers(server: SolusServer, deps: HostResourceHandlerDeps): void {
  function requireClientId(ctx: HandlerCtx): string {
    if (!ctx.clientId) throw new Error('A watch of this host requires a connected client')
    return ctx.clientId
  }

  server.register('hostResources', async () => {
    const resources = await deps.reader.read()
    const alwaysOn = deps.uptime.alwaysOn
    return alwaysOn === undefined ? resources : { ...resources, alwaysOn }
  })
  server.register('hostLoadWatch', async (_args, ctx) => deps.load.watch(requireClientId(ctx)))
  server.register('hostLoadUnwatch', async (_args, ctx) => { deps.load.unwatch(requireClientId(ctx)) })
  server.register('hostTelemetrySubscribe', async (_args, ctx) => deps.telemetry.subscribe(requireClientId(ctx)))
  server.register('hostTelemetryUnsubscribe', async (_args, ctx) => { deps.telemetry.unsubscribe(requireClientId(ctx)) })
}
