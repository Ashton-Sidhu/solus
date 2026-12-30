import type { HostCapabilities } from '@solus/contracts/types'
import { MAX_DIRECT_FILE_UPLOAD_BYTES } from '@solus/contracts/media-types'
import { readEnvironmentName, writeEnvironmentName } from '../../host/environment-name'
import { machineDisplayName } from '../../platform/host-display-name'
import { appVersion, solusDir } from '../../platform/paths'
import type { SolusServer } from '../server'
import { browserRecordingEncoderHost } from '../../browser/surface-driver'
import type { Principal } from '../../admission/principal'
import { acceptsDirectFileUploads } from './attachment-handlers'
import { ownsVault } from './vault-handlers'
import type { ProbedHostCapabilities } from './setup-handlers'

export function registerCapabilityHandlers(
  server: SolusServer,
  probe: (principal: Principal) => Promise<ProbedHostCapabilities>,
): void {
  server.register('environmentNameSet', ([name]) => writeEnvironmentName(solusDir(), name))
  server.register('serverGetCapabilities', async (_args, ctx): Promise<HostCapabilities> => {
    const probed = await probe(ctx.principal)

    const environmentName = readEnvironmentName(solusDir())
    const capabilities: HostCapabilities = {
      ...probed,
      version: appVersion(),
      name: machineDisplayName(),
      environmentName,
      sessionDirectoryOpen: server.hasHandler('sessionDirectoryOpen') && server.hasHandler('solusApiRequest'),
      sessionShell: server.hasHandler('sessionShellOpen') && server.hasHandler('solusApiRequest'),
      sessionListSettledAfter: server.hasHandler('solusApiRequest'),
      sessionWorkspace: ctx.principal.kind !== 'guest' && server.hasHandler('sessionWorkspace'),
      stopSessionTurn: server.hasHandler('stopSessionTurn'),
      gitBranchPage: server.hasHandler('gitBranchPage'),
      gitCancelAction: server.hasHandler('gitCancelAction'),
      linkedSessions: ctx.principal.kind !== 'guest' && server.hasHandler('linkedSessions'),
      attachUpload: server.hasHandler('attachUpload'),
      attachStreamUpload: server.hasHandler('attachUploadToken'),
      pastedSecretFiles: ctx.principal.kind !== 'guest' && server.hasHandler('secretStorePasted'),
      vaultSecretFiles: ownsVault(ctx) && server.hasHandler('secretStoreFromVault'),
      assetUrls: server.hasHandler('assetCreateUrl'),
      projectFilesArchive: server.hasHandler('projectFilesArchive'),
      githubMediaUrls: server.hasHandler('prMediaUrl'),
      shareSessionLinks: ctx.principal.kind !== 'guest' && server.hasHandler('shareSessionLinks'),
      skillsInstall: server.hasHandler('skillsInstall'),
      skillsSearch: server.hasHandler('skillsSearch'),
      skillsFromSource: server.hasHandler('skillsFromSource'),
      skillsPreview: server.hasHandler('skillsPreview') && server.hasHandler('skillsPopular') && server.hasHandler('skillsRead'),
      skillsManage: server.hasHandler('skillsList') && server.hasHandler('skillsRemove'),
      checkoutStatus: server.hasHandler('gitRepositoryStatus'),
      voiceModel: server.hasHandler('voiceModelStatus'),
      hostLoad: server.hasHandler('hostLoadWatch'),
      voiceStreaming: server.hasHandler('voiceStreamStart'),
      automations: server.hasHandler('automationList'),
      automationTargets: ctx.principal.kind !== 'guest' && server.hasHandler('automationCreate'),
      codeIntel: server.hasHandler('codeIntelStatus'),
      githubProvider: server.hasHandler('providerStatus'),
      browser: server.hasHandler('browserListPages'),
      browserRecording: server.hasHandler('browserRecordingStart') && browserRecordingEncoderHost() !== null,
      hostUpdates: server.hasHandler('hostUpdateStatus'),
      modelProfiles: server.hasHandler('modelProfilesStatus'),
      atlassianProvider: server.hasHandler('atlassianStatus'),
    }
    if (acceptsDirectFileUploads(ctx)) capabilities.directFileUploadBytes = MAX_DIRECT_FILE_UPLOAD_BYTES
    if (ctx.principal.kind === 'guest') {
      delete capabilities.name
      delete capabilities.environmentName
    }
    return capabilities
  })
}
