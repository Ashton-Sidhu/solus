import { hostPolicies } from '../../host/policy/host-policy-store'
import { resolveProjectRoot } from '../../project-config/project-config'
import { resolveHomePath } from '../../platform/paths'
import { privateProviderInstances } from '../../execution/seats/provider-instances'
import { requirePersonKey } from '../../connection-credentials/acting-scope'
import { z } from 'zod'
import {
  getHostConfig,
  resolveSourceControlWriterModel,
  resolveTextGenerationModel,
  setHostConfig,
} from '../../host/settings'
import { hostConfigPatchSchema } from '@solus/contracts/host-config'
import { namesThisMachine } from '../web-page-requests'
import { DEFAULT_EXECUTION_PREFERENCES } from '@solus/contracts/settings'
import { configureOtel, otelActiveSignals, otelManagedByEnvironment } from '../../otel'
import type { SolusServer } from '../server'
import { SOLUS_TOOL_AGENT_IDS, type OtelSettingsSnapshot, type TextGenerationSettingsSnapshot } from '@solus/contracts/types'
import type { HostConfigSnapshot } from '@solus/contracts/host-config'
import type { SessionRuntime } from '../../execution/session-runtime'
import { enrichAgentMetadata } from './session-handlers'
import { actingPersonalSettings, patchActingPersonalSettings, pullActingPersonalSettings, setActingSettingsSync } from '../../execution/person-settings'

export function registerSettingsHandlers(
  server: SolusServer,
  deps: { sessionRuntime: SessionRuntime; onHostConfigChanged: (snapshot: HostConfigSnapshot) => void; onProviderInstancesChanged: () => void },
): void {
  server.register('providerInstancesGet', () => privateProviderInstances().snapshot(requirePersonKey()))
  server.register('providerInstancesWrite', ([request]) => {
    const normalized = request.change.kind === 'project' ? { ...request, change: { ...request.change, override: { ...request.change.override, projectRoot: resolveProjectRoot(resolveHomePath(request.change.override.projectRoot)) } } } : request
    const snapshot = privateProviderInstances().write(requirePersonKey(), normalized)
    deps.onProviderInstancesChanged()
    return snapshot
  })

  server.register('configGet', () => getHostConfig())

  server.register('personalSettingsGet', () => actingPersonalSettings())
  server.register('personalSettingsPatch', ([change]) => patchActingPersonalSettings(change))
  server.register('personalSettingsChanged', () => pullActingPersonalSettings())
  server.register('personalSettingsSyncSet', ([syncSettings]) => setActingSettingsSync(syncSettings))

  server.register('configUpdate', async (args) => {
    const [update] = args
    const parsed = hostConfigPatchSchema.safeParse(update ?? {})
    if (!parsed.success) throw new Error(`Host config refused: ${z.prettifyError(parsed.error)}`)
    const patch = parsed.data
    if (patch.publicAddress && namesThisMachine(new URL(patch.publicAddress).hostname)) {
      throw new Error('Enter the https address of your own proxy or tunnel. A name of this machine, such as localhost or an IP address, is not one.')
    }
    const snapshot = Object.keys(patch).length ? setHostConfig(patch) : getHostConfig()
    try {
      if (patch.otel) await configureOtel(snapshot.config.otel, hostPolicies().hostSetting('otel') !== null)
    } finally {
      deps.onHostConfigChanged(getHostConfig())
    }
    return getHostConfig()
  })

  const textGenerationSnapshot = async (): Promise<TextGenerationSettingsSnapshot> => {
    const agents = await Promise.all(
      deps.sessionRuntime
        .getBackendIds()
        .filter((id) => SOLUS_TOOL_AGENT_IDS.some((agent) => agent === id))
        .map((id) => deps.sessionRuntime.getMetadataFor(id))
        .filter((metadata) => metadata !== undefined)
        .map((metadata) => enrichAgentMetadata(metadata, deps.sessionRuntime)),
    )
    return {
      textGenerationModel: DEFAULT_EXECUTION_PREFERENCES.textGenerationModel,
      sourceControlWriterModel: DEFAULT_EXECUTION_PREFERENCES.sourceControlWriterModel,
      sourceControlWriting: DEFAULT_EXECUTION_PREFERENCES.sourceControlWriting,
      effectiveTextGenerationModel: resolveTextGenerationModel(undefined),
      effectiveSourceControlWriterModel: resolveSourceControlWriterModel(undefined),
      agents,
    }
  }

  server.register('textGenerationSettingsGet', () => textGenerationSnapshot())

  server.register('otelSettingsGet', () => ({
    settings: getHostConfig().config.otel,
    managedByEnvironment: otelManagedByEnvironment(),
    active: otelActiveSignals(),
  } satisfies OtelSettingsSnapshot))
}
