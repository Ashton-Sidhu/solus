import { z } from 'zod'
import { HOST_CPU_PROFILE_MAX_SECONDS } from '@solus/contracts/host-resources'
import { readVisibleSessionRecords } from '../../data/sessions/session-records'
import type { HostLoadWatch } from '../../host/host-load'
import type { HostResourceReader } from '../../host/host-resources'
import type { ProcessDiagnostics } from '../../host/process-diagnostics'
import type { ResourceTelemetry } from '../../host/resource-telemetry'
import type { HandlerCtx, SolusServer } from '../server'

export interface HostResourceHandlerDeps {
  uptime: { readonly alwaysOn: boolean | undefined }
  reader: HostResourceReader
  telemetry: ResourceTelemetry
  load: HostLoadWatch
  diagnostics: ProcessDiagnostics
}

const profileSecondsSchema = z.number().int().min(1).max(HOST_CPU_PROFILE_MAX_SECONDS)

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
  server.register('hostLoadWatch', async (_args, ctx) => {
    const { actor } = ctx
    return deps.load.watch(requireClientId(ctx), (ids) => readVisibleSessionRecords(actor, ids))
  })
  server.register('hostLoadUnwatch', async (_args, ctx) => { deps.load.unwatch(requireClientId(ctx)) })
  server.register('hostTelemetrySubscribe', async (_args, ctx) => deps.telemetry.subscribe(requireClientId(ctx)))
  server.register('hostTelemetryUnsubscribe', async (_args, ctx) => { deps.telemetry.unsubscribe(requireClientId(ctx)) })
  server.register('hostDiagnostics', async () => deps.diagnostics.read())
  server.register('hostCpuProfile', async ([seconds]) => deps.diagnostics.recordCpuProfile(profileSecondsSchema.parse(seconds)))
}
